import os

# The tests never call the AI service: a key set on this machine is ignored here.
os.environ.pop("ANTHROPIC_API_KEY", None)
