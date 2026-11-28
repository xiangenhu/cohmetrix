# SKO server SDK snapshot

Downloaded 2026-11-28 from the live gateway:
- https://oauth.skoonline.org/genaiInstruction/sdk.js (saved as genai-client.js)
- https://oauth.skoonline.org/genaiInstruction/direct-execution.js

Backend only. Used for consent exchange, application-held credential handoff,
and direct HTTPS text transport. No proxy inference path is selected by the app.
Keep the two files together; transport requires ipaddr.js. Review contract and
regression tests when updating the snapshot.
