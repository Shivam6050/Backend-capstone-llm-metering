import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, MagicMock

MODULE = Path(__file__).resolve().parents[1] / "client/native-plugin/hooks/meter.py"
spec = importlib.util.spec_from_file_location("meter", MODULE)
meter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(meter)


class RuntimePlugin(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, {"LLM_METER_DATA": folder.name})
        env.start()
        self.addCleanup(env.stop)
        self.db = meter.open_store("fixture")
        self.addCleanup(self.db.close)

    def test_request_retries_keep_the_same_id_but_identical_attempts_are_independent(self):
        data = dict(hook_event_name="PostModelRequest", session_id="s", turn_id="t", status="completed",
                    token_usage=dict(input_tokens=11, cached_input_tokens=3, output_tokens=4, reasoning_output_tokens=1))
        one, two = (meter.codex_event(data, self.db) for _ in range(2))
        self.assertNotEqual(one["eventId"], two["eventId"])
        self.assertEqual(one["turnId"], two["turnId"])
        self.assertEqual(one["input"], 11)
        self.assertIsNone(meter.codex_event(dict(data, token_usage=None), self.db)["input"])
        with self.db:
            meter.enqueue(self.db, one)
        with patch.object(meter.request, "build_opener") as transport:
            transport.return_value.open.side_effect = OSError("offline")
            with self.assertRaises(OSError):
                meter.deliver(self.db, "key")
            transport.return_value.open.side_effect = None
            reply = MagicMock(status=200)
            reply.read.return_value = b'{"added":0}'
            transport.return_value.open.return_value.__enter__.return_value = reply
            self.assertEqual(meter.deliver(self.db, "key"), 1)
            self.assertEqual(transport.return_value.open.call_args_list[0].args[0].data,
                             transport.return_value.open.call_args_list[1].args[0].data)
            self.assertEqual(meter.deliver(self.db, "key"), 0)

    def test_prompt_storage_requires_local_opt_in(self):
        data = dict(session_id="s", turn_id="t", hook_event_name="UserPromptSubmit", prompt="private prompt")
        meter.codex_event(data, self.db)
        self.assertEqual(self.db.execute("SELECT count(*) FROM drafts").fetchone()[0], 0)
        self.db.execute("INSERT INTO settings VALUES('coach','enabled')")
        meter.codex_event(data, self.db)
        meter.codex_event(dict(data, hook_event_name="Stop", last_assistant_message="reply"), self.db)
        self.assertEqual(self.db.execute("SELECT prompt,reply FROM drafts").fetchone(), ("private prompt","reply"))
        self.assertEqual(self.db.execute("SELECT count(*) FROM pending").fetchone()[0], 0)

    def test_claude_wire_event_cache_math_and_retry_deduplication(self):
        values = {"event.name":"api_request","event.sequence":"2","session.id":"s","prompt.id":"t","model":"Claude",
                  "input_tokens":"4","output_tokens":"5","cache_read_tokens":"10","cache_creation_tokens":"2",
                  "cost_usd_micros":"94","prompt":"private","response":"private","tool_input":"private"}
        entry = {"timeUnixNano":"1800000000000000000","attributes":[{"key":k,"value":{"stringValue":v}} for k,v in values.items()]}
        payload = {"resourceLogs":[{"scopeLogs":[{"logRecords":[entry]}]}]}
        row, = meter.claude_events(payload,self.db)
        self.assertEqual((row["input"],row["cacheRead"],row["cacheWrite"],row["output"],row["apiUsdMicros"]), (16,10,2,5,94))
        self.assertNotIn("private",json.dumps(row))
        self.assertEqual(row,list(meter.claude_events(payload,self.db))[0])
        self.assertEqual(self.db.execute("SELECT count(*) FROM drafts").fetchone()[0],0)


if __name__ == "__main__":
    unittest.main()
