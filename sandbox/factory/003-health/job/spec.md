# Spec
Goal: a health endpoint for monitoring.
- AC1: GET /health answers 200 with {"status":"ok"}
- AC2: an unknown path still answers 404
