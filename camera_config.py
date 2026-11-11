"""
Single place to configure the IP cameras offered in the camera dropdown.
Edit the values below; nothing else in the code needs to change.
"""

# Every camera address is CAMERA_IP_PREFIX + one of CAMERA_IP_SUFFIXES
CAMERA_IP_PREFIX = "192.168.1."
CAMERA_IP_SUFFIXES = [65, 66, 67, 68, 69, 70]
DEFAULT_CAMERA_SUFFIX = 65  # selected on first use

# Shared login for all cameras (kept server-side, never sent to the browser)
CAMERA_USERNAME = "admin"
CAMERA_PASSWORD = "CV@hikvision"

# Hikvision main stream. Use /Streaming/Channels/102 for the lighter sub-stream.
CAMERA_RTSP_PATH = "/Streaming/Channels/101"

# If a camera ever fails to connect because of the '@' in the password,
# set this to True to send it URL-encoded ('%40') instead.
ENCODE_PASSWORD_IN_URL = False


def camera_ip(suffix) -> str:
    return f"{CAMERA_IP_PREFIX}{int(suffix)}"


def build_rtsp_url(suffix) -> str:
    """Full RTSP URL for one camera, e.g. rtsp://admin:CV@hikvision@192.168.1.65/Streaming/Channels/101"""
    password = CAMERA_PASSWORD.replace("@", "%40") if ENCODE_PASSWORD_IN_URL else CAMERA_PASSWORD
    return f"rtsp://{CAMERA_USERNAME}:{password}@{camera_ip(suffix)}{CAMERA_RTSP_PATH}"


def public_config() -> dict:
    """What the browser may see: labels and ids only, no credentials."""
    return {
        "default": str(DEFAULT_CAMERA_SUFFIX),
        "cameras": [{"id": str(s), "label": camera_ip(s)} for s in CAMERA_IP_SUFFIXES],
    }
