"""Thu nho anh san pham."""
import sys
print("image-resizer 0.8.1", flush=True)
try:
    from PIL import Image
except ModuleNotFoundError as e:
    print(f"Traceback (most recent call last):\n  File \"/app/resizer.py\", line 5, in <module>\n    from PIL import Image\nModuleNotFoundError: {e}", file=sys.stderr, flush=True); sys.exit(1)
