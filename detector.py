"""Pretrained image classifier used by DeepFake Detective."""

import logging
import threading
import time
from pathlib import Path

import torch
import torch.nn.functional as F
from PIL import Image, ImageOps, UnidentifiedImageError
from transformers import AutoImageProcessor, AutoModelForImageClassification

import config

logger = logging.getLogger(__name__)

# A very large image can expand far beyond its 10 MB file size.
Image.MAX_IMAGE_PIXELS = 40_000_000

_processor = None
_model = None
_device = None
_load_error = None
_inference_lock = threading.Lock()


class ModelLoadError(Exception):
    """The pretrained model could not be downloaded or loaded."""


class ImageValidationError(Exception):
    """The file is unsupported, unreadable, or corrupted."""


class InferenceError(Exception):
    """The model failed while analyzing a readable image."""


def get_status():
    """Return the current model state for the health endpoint."""
    return {
        "model_id": config.MODEL_ID,
        "loaded": _model is not None and _processor is not None,
        "device": None if _device is None else str(_device),
        "cuda_available": bool(torch.cuda.is_available()),
        "error": _load_error,
    }


def _select_device():
    """Use CUDA only when it was requested and this PyTorch build supports it."""
    if config.DEVICE_PREFERENCE == "cuda" and torch.cuda.is_available():
        return torch.device("cuda")
    if config.DEVICE_PREFERENCE == "cuda":
        logger.warning("CUDA was requested, but it is not available. Using CPU.")
    return torch.device("cpu")


def load_model():
    """Download the model on first use, then keep it in memory."""
    global _processor, _model, _device, _load_error

    if _model is not None and _processor is not None:
        return get_status()

    try:
        _device = _select_device()
        logger.info("Loading %s on %s", config.MODEL_ID, _device)
        _processor = AutoImageProcessor.from_pretrained(config.MODEL_ID)
        _model = AutoModelForImageClassification.from_pretrained(config.MODEL_ID)
        _model.to(_device)
        _model.eval()
        _load_error = None
    except Exception as exc:
        _processor = None
        _model = None
        _load_error = str(exc)
        raise ModelLoadError(
            "The AI model could not be loaded. Check the internet connection "
            "on the first run, then try again."
        ) from exc

    return get_status()


def _label_for_index(id2label, index):
    """Read a label from the model config without assuming what index 0 means."""
    if index in id2label:
        label = id2label[index]
    elif str(index) in id2label:
        label = id2label[str(index)]
    else:
        raise InferenceError(f"The model config has no label for index {index}.")
    return str(label).strip().lower()


def _open_image(image_path):
    """Open one still image and apply its EXIF orientation."""
    path = Path(image_path)
    try:
        with Image.open(path) as image:
            image.load()
            image = ImageOps.exif_transpose(image)
            if image.mode != "RGB":
                image = image.convert("RGB")
            else:
                image = image.copy()
    except Image.DecompressionBombError as exc:
        raise ImageValidationError(
            "The image is too large to analyze safely."
        ) from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageValidationError(
            "The file is not a readable JPG or PNG, or it is corrupted."
        ) from exc

    if image.width < 1 or image.height < 1:
        raise ImageValidationError("The image has no visible pixels.")
    return image


def _build_explanation(result_label, raw_label, confidence, scores):
    """Describe the actual softmax scores without calling them proof."""
    others = [
        f"{label} {score:.1f}%"
        for label, score in scores.items()
        if label != raw_label
    ]
    other_text = ""
    if others:
        other_text = " The other score was " + ", ".join(others) + "."
    return (
        f"{result_label}. The model label '{raw_label}' received a softmax "
        f"score of {confidence:.1f}%.{other_text} This is the classifier's "
        "class score, not a verified probability that the image is authentic."
    )


def predict(image_path):
    """Run one image through the loaded classifier."""
    if _model is None or _processor is None:
        load_model()

    image = _open_image(image_path)
    started = time.perf_counter()

    try:
        with _inference_lock:
            with torch.inference_mode():
                encoded = _processor(images=image, return_tensors="pt")
                encoded = {
                    name: value.to(_device) if torch.is_tensor(value) else value
                    for name, value in encoded.items()
                }
                logits = _model(**encoded).logits
                probabilities = F.softmax(logits, dim=-1)[0]
    except (ModelLoadError, ImageValidationError, InferenceError):
        raise
    except Exception as exc:
        raise InferenceError("The model could not analyze this image.") from exc

    processing_time = round(time.perf_counter() - started, 2)
    id2label = _model.config.id2label
    scores = {}
    for index, probability in enumerate(probabilities.tolist()):
        label = _label_for_index(id2label, index)
        scores[label] = float(probability) * 100

    best_index = int(torch.argmax(probabilities).item())
    raw_label = _label_for_index(id2label, best_index)
    if raw_label not in config.LABEL_TO_PREDICTION:
        raise InferenceError(
            f"Unexpected model label '{raw_label}'. Expected 'artificial' or 'human'."
        )

    confidence = round(scores[raw_label], 1)
    prediction = config.LABEL_TO_PREDICTION[raw_label]
    result_label = config.LABEL_TO_RESULT[raw_label]

    return {
        "success": True,
        "prediction": prediction,
        "result_label": result_label,
        "confidence": confidence,
        "processing_time": processing_time,
        "raw_label": raw_label,
        "scores": {label: round(score, 1) for label, score in scores.items()},
        "message": f"Model prediction: {prediction}",
        "explanation": _build_explanation(
            result_label, raw_label, confidence, scores
        ),
        "disclaimer": config.DISCLAIMER,
        "model_id": config.MODEL_ID,
        "device": str(_device),
    }