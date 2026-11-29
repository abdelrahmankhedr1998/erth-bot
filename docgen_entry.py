"""GitHub Actions entry for heavy generation jobs dispatched by the Cloudflare
worker. Usage: python docgen_entry.py --chat-id N --kind pdf|xlsx|docx|stickers
--payload '<text or json>'"""
import argparse
import json

import bot


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--chat-id", type=int, required=True)
    p.add_argument("--kind", required=True, choices=["pdf", "xlsx", "docx", "stickers"])
    p.add_argument("--payload", required=True)
    args = p.parse_args()

    if args.kind == "stickers":
        files = json.loads(args.payload).get("files", [])
        for f in files:
            bot.add_media(args.chat_id, {"file_id": f["file_id"]}, f.get("kind", "static"), f.get("suffix", ".png"))
        bot.build_and_send_pack(args.chat_id)
    else:
        bot.handle_document(args.chat_id, args.kind, args.payload)


if __name__ == "__main__":
    main()
