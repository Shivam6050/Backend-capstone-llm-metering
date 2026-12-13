---
name: read-usage-report
description: Read daily enterprise ChatGPT or Claude usage and spend through the connected LLM Meter workspace when someone asks about tokens, credits, or employee usage.
---

Use `get_native_usage_report` with the requested provider and a completed UTC date. The service defaults to yesterday. For employee comparisons, follow `nextOffset` until all people have been read. Use the independent organization summary for totals. Employee rows can omit unattributed activity. Cached reads are already included in input.

Use the reported USD field for usage spend and show credits separately. A missing field is unavailable. A provider-reported zero is valid. Seat fees and invoice adjustments require the billing statement. The billing report contains no prompt text or employee productivity assessments.

If the provider is disconnected, direct the workspace owner to **Data sources → Native app usage** in LLM Meter. Credentials belong in that form.
