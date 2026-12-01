"""Web server for DeepFake Detective."""

import logging
import uuid
from pathlib import Path

from flask import Flask, jsonify, render_template, request
from PIL import Image, UnidentifiedImageError
from werkzeug.exceptions import RequestEntityTooLarge

import config
import detector

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = config.MAX_FILE_SIZE_BYTES

# Pillow reports normal JPEG files as JPEG. Some phone photos are MPO.
ACCEPTED_FORMATS = {"JPEG", "PNG", "MPO"}


def error_response(message, status_code):
    """Return one JSON error shape for every failed request."""
    return jsonify({"success": False, "error": message, "message": message}), status_code


def _remove_upload(path):
    if path is None:
        return
    try:
        path.unlink(missing_ok=True)
    except OSError:
        logger.warning("Could not delete temporary upload %s", path)


def _validate_saved_image(path):
    """Check size and actual image format after the file has been saved."""
    size = path.stat().st_size
    if size <= 0:
        raise detector.ImageValidationError("The uploaded file is empty.")
    if size > config.MAX_FILE_SIZE_BYTES:
        raise detector.ImageValidationError("The image is larger than 10 MB.")

    try:
        with Image.open(path) as image:
            image.verify()
        with Image.open(path) as image:
            image_format = (image.format or "").upper()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise detector.ImageValidationError(
            "The file is not a readable JPG or PNG, or it is corrupted."
        ) from exc

    if image_format not in ACCEPTED_FORMATS:
        raise detector.ImageValidationError("Only JPG, JPEG, and PNG images are supported.")


@app.get("/")
def home():
    return render_template("index.html")


@app.get("/api/health")
def health():
    status = detector.get_status()
    return jsonify(
        {
            "success": True,
            "backend": "ok",
            "model_loaded": status["loaded"],
            "model_id": status["model_id"],
            "device": status["device"],
            "cuda_available": status["cuda_available"],
            "error": status["error"],
        }
    )


@app.post("/api/detect")
def detect():
    upload = request.files.get("image")
    if upload is None or not (upload.filename or "").strip():
        return error_response("No image was uploaded.", 400)

    extension = Path(upload.filename).suffix.lower()
    if extension not in config.ALLOWED_EXTENSIONS:
        return error_response("Only JPG, JPEG, and PNG images are supported.", 400)

    saved_path = config.UPLOAD_DIR / f"{uuid.uuid4().hex}{extension}"
    try:
        upload.save(saved_path)
        _validate_saved_image(saved_path)
        result = detector.predict(saved_path)
        return jsonify(result)
    except detector.ImageValidationError as exc:
        return error_response(str(exc), 400)
    except detector.ModelLoadError as exc:
        logger.exception("Model loading failed")
        return error_response(str(exc), 503)
    except detector.InferenceError as exc:
        logger.exception("Inference failed")
        return error_response(str(exc), 500)
    except Exception:
        logger.exception("Unexpected detection error")
        return error_response("The server could not analyze this image.", 500)
    finally:
        _remove_upload(saved_path)


@app.errorhandler(RequestEntityTooLarge)
def file_too_large(_error):
    return error_response("The image is larger than 10 MB.", 413)


@app.errorhandler(404)
def not_found(_error):
    if request.path.startswith("/api/"):
        return error_response("The requested API endpoint was not found.", 404)
    return "Page not found.", 404


@app.errorhandler(405)
def method_not_allowed(_error):
    if request.path.startswith("/api/"):
        return error_response("This API endpoint does not accept that request method.", 405)
    return "Method not allowed.", 405


if __name__ == "__main__":
    try:
        detector.load_model()
    except detector.ModelLoadError as exc:
        logger.error("%s", exc)
    app.run(host=config.HOST, port=config.PORT, debug=False, threaded=True)