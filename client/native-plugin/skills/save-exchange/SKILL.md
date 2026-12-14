---
name: save-exchange
description: Preview visible token estimates and save a selected ChatGPT or Claude exchange when the user explicitly requests it.
---

Show the exact user prompt and assistant reply proposed for sharing with LLM Meter. Ask for approval to transmit these two texts for counting. After approval, call preview_selected_exchange with the provider and verbatim texts. If the text is incomplete, ask the user to select it. Return the estimated input, estimated output and clickable review link. The user completes the save in their browser. Send only the selected exchange. Never infer missing text or token usage.
