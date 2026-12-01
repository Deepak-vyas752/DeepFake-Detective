"""Shared settings for DeepFake Detective."""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

# Official model: https://huggingface.co/Organika/sdxl-detector
# config.json labels are "artificial" (index 0) and "human" (index 1).
MODEL_ID = "Organika/sdxl-detector"

# Product names for the model's actual labels.
# Index 0 is artificial, so this map must not treat 0 as Real.
LABEL_TO_PREDICTION = {
    "artificial": "AI-Generated",
    "human": "Real",
}

LABEL_TO_RESULT = {
    "artificial": "Likely AI-Generated",
    "human": "Likely Real",
}

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}
MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

# Default is CPU. A CUDA build of PyTorch can be selected with
# $env:DEEPFAKE_DEVICE = "cuda" before starting the app.
DEVICE_PREFERENCE = os.environ.get("DEEPFAKE_DEVICE", "cpu").strip().lower()

HOST = os.environ.get("DEEPFAKE_HOST", "127.0.0.1")
PORT = int(os.environ.get("DEEPFAKE_PORT", "5000"))

DISCLAIMER = (
    "This is a probabilistic model score, not proof that an image is authentic "
    "or AI-generated. The classifier was tuned mainly on photographs and "
    "SDXL-style images. Other generators, screenshots, paintings, and heavily "
    "edited files can be misclassified."
)