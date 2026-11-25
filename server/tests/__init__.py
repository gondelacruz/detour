import os

# The tests never call the AI service: a key or federation setting on this machine is ignored here.
for _name in ("ANTHROPIC_API_KEY", "ANTHROPIC_FEDERATION_RULE_ID", "ANTHROPIC_ORGANIZATION_ID",
              "ANTHROPIC_SERVICE_ACCOUNT_ID", "ANTHROPIC_WORKSPACE_ID", "ANTHROPIC_IDENTITY_TOKEN_FILE",
              "ANTHROPIC_IDENTITY_TOKEN"):
    os.environ.pop(_name, None)
