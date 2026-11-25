"""The kinds of place a guide can hold. Kept apart so the deck builder and the AI guide writer share them without importing each other."""

KINDS = ("walk", "sight", "view", "market", "museum", "food", "trip")
PHOTO_KINDS = ("sight", "museum", "view", "walk")   # kinds that can have a photo
