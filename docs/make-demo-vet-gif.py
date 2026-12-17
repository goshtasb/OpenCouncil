#!/usr/bin/env python3
"""Render docs/demo-vet.gif from the saved Quibi `council vet` log.

The log is docs/demo-vet-quibi.txt (a real run, 355 s, verdict no-go). This script
does not call a model. Every terminal line is a log line, a wrap of one, or a cut
of one (prefix, ellipsis, suffix). Three exceptions, marked in the timeline:

- the typed `council vet "..."` line, reconstructed from the log's Idea breakdown
  because the typed prompt is not in the log
- the caption "355 s, sped up"
- the repository URL asked for on the closing beat

Follows the Pillow terminal window in docs/make-demo-gif.py. Re-run from the repo
root: python3 docs/make-demo-vet-gif.py
"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG_PATH = os.path.join(ROOT, "docs", "demo-vet-quibi.txt")
OUT = os.path.join(ROOT, "docs", "demo-vet.gif")

# Reconstructed from the Idea breakdown in the saved verdict, not from a typed line.
# The breakdown says: original 10-minute episodes for a phone, for the commute,
# one subscription at $7.99 a month, and blocking clips, screenshots, and TV viewing.
COMMAND = 'council vet "10-minute phone episodes for the commute, $7.99 a month, no sharing and no TV"'

CAPTION = "355 s, sped up"
REPO_URL = "https://github.com/goshtasb/OpenCouncil"

W = 1000
FS = 32
FONT_DIR = "/usr/share/fonts/truetype/dejavu/"
REG = ImageFont.truetype(FONT_DIR + "DejaVuSansMono.ttf", FS)
BOLD = ImageFont.truetype(FONT_DIR + "DejaVuSansMono-Bold.ttf", FS)
CAP_FS = 26
CAP = ImageFont.truetype(FONT_DIR + "DejaVuSansMono-Bold.ttf", CAP_FS)

BG = (24, 24, 27)
FG = (236, 236, 232)
DIM = (168, 168, 176)
GREEN = (126, 231, 135)
CYAN = (110, 220, 220)
AMBER = (241, 196, 15)
BARC = (40, 40, 44)
PAD, BAR = 22, 40
LH = FS + 12
TEXT_W = W - PAD * 2


def load_log():
    with open(LOG_PATH, encoding="utf-8") as f:
        return f.read().splitlines()


LOG_LINES = load_log()


def from_log(line):
    """A full log line, or a cut of one: start + ellipsis + end, both copied."""
    if line in LOG_LINES:
        return line
    if "…" in line:
        head, tail = line.split("…", 1)
        for src in LOG_LINES:
            if src.startswith(head) and src.endswith(tail) and len(head) + len(tail) < len(src):
                return line
    raise SystemExit(f"line is not in the saved log:\n{line}")


def wrap(text, font, max_w):
    if text == "":
        return [""]
    lines, cur = [], ""

    def chunks(token):
        if font.getlength(token) <= max_w:
            return [token]
        out, buf = [], ""
        for ch in token:
            if font.getlength(buf + ch) <= max_w:
                buf += ch
                continue
            cut = max(buf.rfind("/"), buf.rfind("-"), buf.rfind("?"))
            if cut >= 8:
                out.append(buf[:cut + 1])
                buf = buf[cut + 1:] + ch
                continue
            if buf:
                out.append(buf)
            buf = ch
        if buf:
            out.append(buf)
        return out

    for token in text.split(" "):
        for piece in chunks(token):
            cand = piece if cur == "" else cur + " " + piece
            if font.getlength(cand) <= max_w:
                cur = cand
            else:
                if cur:
                    lines.append(cur)
                cur = piece
    if cur:
        lines.append(cur)
    return lines or [""]


def style_line(text, dim=False):
    """Color a log line without changing its characters."""
    color = DIM if dim else FG
    bold = False
    if text.startswith("Done in ") or text == "**no-go**" or text.startswith("## Verdict"):
        bold = True
        color = AMBER if not dim else DIM
    elif text.startswith("ℹ"):
        color = CYAN if not dim else DIM
    elif text.startswith("http"):
        color = CYAN if not dim else DIM
    elif "confirmed" in text:
        color = GREEN if not dim else DIM
    return text, color, bold


def prompt_as_lines(typed, cursor):
    text = "$ " + typed + ("▌" if cursor else "")
    wrapped = wrap(text, BOLD, TEXT_W)
    lines = []
    for i, part in enumerate(wrapped):
        if i == 0 and part.startswith("$ "):
            lines.append([("$ ", GREEN, BOLD), (part[2:], FG, BOLD)])
        else:
            lines.append([(part, FG, BOLD)])
    return [("spans", line) for line in lines]


def block_spans(lines, dim=False):
    out = []
    for line in lines:
        font = BOLD if (line.startswith("Done in ") or line == "**no-go**") else REG
        for part in wrap(line, font, TEXT_W):
            text, color, bold = style_line(part, dim=dim)
            out.append(("spans", [(text, color, BOLD if bold else font)]))
    return out


def paint(span_rows, caption=None):
    cap_h = 64 if caption else 0
    body = max(1, len(span_rows))
    h = BAR + PAD * 2 + LH * body + cap_h
    # Keep every beat the same height so the GIF does not jump. Tallest beat sets H.
    img = Image.new("RGB", (W, h), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, BAR], fill=BARC)
    for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse([PAD + i * 22, 14, PAD + i * 22 + 12, 26], fill=c)
    title = "council vet"
    d.text(((W - REG.getlength(title)) / 2, 8), title, font=REG, fill=DIM)
    y = BAR + PAD
    for kind, spans in span_rows:
        if kind != "spans":
            raise SystemExit("paint expected spans")
        x = PAD
        for text, color, font in spans:
            d.text((x, y), text, font=font, fill=color)
            x += font.getlength(text)
        y += LH
    if caption:
        bar_top = h - cap_h
        d.rectangle([0, bar_top, W, h], fill=(46, 42, 24))
        tw = CAP.getlength(caption)
        d.text(((W - tw) / 2, bar_top + 16), caption, font=CAP, fill=AMBER)
    return img


def fit_canvas(images):
    """Pad every frame to the same size. A GIF cannot change frame size cleanly."""
    width = max(im.width for im in images)
    height = max(im.height for im in images)
    out = []
    for im in images:
        if im.size == (width, height):
            out.append(im)
            continue
        canvas = Image.new("RGB", (width, height), BG)
        canvas.paste(im, (0, 0))
        out.append(canvas)
    return out


def main():
    seat_header = from_log("| Seat | CLI version | Configured model | Served model | Status |")
    seats = [
        from_log("| Claude (opus) | 2.1.337 (Claude Code) | opus | claude-opus-5-5 | confirmed |"),
        from_log("| Gemini (gemini-4-neon-high) | agy 1.5.31 | gemini-4-neon-high | — | confirmed |"),
        from_log("| Grok (grok-4.7) | grok 1.0.60 (01a8e1c591c0) [stable] | grok-4.7 | grok-4.7-build | confirmed |"),
        from_log("| Claude (opus) | 2.1.337 (Claude Code) | opus | claude-opus-5-5 | confirmed |"),
    ]
    researchers = from_log(
        "ℹ Researchers: Claude (opus), Gemini (gemini-4-neon-high), Grok (grok-4.7). "
        "Merger: Claude (opus). 4 model calls, with web search and no local file reads."
    )
    research = from_log(
        "ℹ Research: Claude (opus), Gemini (gemini-4-neon-high), Grok (grok-4.7) "
        "look up competitors and failures separately (3 calls)."
    )
    done = from_log("Done in 355 s, 4 calls. Verdict: no-go.")
    verdict_head = [from_log("## Verdict"), from_log("**no-go**"), from_log("### Why")]
    why = [
        from_log(
            "1. Quibi sold short episodes for phones, built for people on the go. It projected more than 7 million subscribers but reportedly had about 500,000 a few weeks before it shut down in 2020. (https://www.nbcnews.com/business/business-news/look-why-quibi-failed-so-soon-after-launching-n1244312)"
        ),
        from_log(
            "2. Quibi blocked screenshots, which made its shows hard to share, and launched without a way to watch on a TV. It changed both only shortly before closing. (https://www.nbcnews.com/business/business-news/look-why-quibi-failed-so-soon-after-launching-n1244312)"
        ),
        from_log(
            "3. In 2025, 69.8% of US workers drove alone to work and only 3.8% took public transportation, so few commuters can watch a phone during the trip. (https://www.census.gov/topics/employment/commuting/guidance/acs-1yr.html)"
        ),
    ]
    writeup_full = from_log(
        "Full write-up: /Users/aflatoongoshtasb/oc-selfvet/benchmark/bench/results/quibi-replay/council-1/vet.md"
    )
    writeup = "Full write-up: …/quibi-replay/council-1/vet.md"
    from_log(writeup)

    def prompt_block(typed, cursor=False):
        return prompt_as_lines(typed, cursor)

    def log_block(lines, dim=False):
        return block_spans(lines, dim=dim)

    typing_stops = [
        'council vet "',
        'council vet "10-minute phone episodes for the commute,',
        'council vet "10-minute phone episodes for the commute, $7.99 a month,',
        COMMAND,
    ]
    frames = []
    durations = []

    # 0-3 s: type the reconstructed command.
    type_ms = [500, 700, 700, 1100]
    for i, partial in enumerate(typing_stops):
        cursor = i < len(typing_stops) - 1
        frames.append(paint(prompt_block(partial, cursor)))
        durations.append(type_ms[i])

    # 3-6 s: seat table from the log. The alignment row is omitted (shortened).
    frames.append(paint(prompt_block(COMMAND) + [("spans", [("", FG, REG)])] + log_block([seat_header] + seats)))
    durations.append(3000)

    # 6-9 s: researchers line, then the research calls starting.
    research_view = prompt_block(COMMAND) + [("spans", [("", FG, REG)])] + log_block([researchers])
    frames.append(paint(research_view))
    durations.append(1500)
    research_view = research_view + log_block([research])
    frames.append(paint(research_view))
    durations.append(1500)

    # 9-11 s: the wait, cut, with the real duration as a caption.
    frames.append(paint(log_block([researchers, research], dim=True), caption=CAPTION))
    durations.append(2000)

    # 11-17 s: verdict and three Why lines, with their source URLs.
    for item in why:
        view = log_block([done, ""]) + log_block(verdict_head + ["", item])
        frames.append(paint(view))
        durations.append(2000)

    # 17-20 s: the file the CLI writes, then the repo URL.
    closing = log_block([done, "", writeup, "", REPO_URL])
    frames.append(paint(closing))
    durations.append(3000)

    if sum(durations) != 20000:
        raise SystemExit(f"duration is {sum(durations)} ms, expected 20000")

    frames = fit_canvas(frames)
    # One palette taken from every beat, so later colors are not remapped to the prompt frame.
    h = frames[0].height
    sheet = Image.new("RGB", (W, h * len(frames)))
    for i, im in enumerate(frames):
        sheet.paste(im, (0, i * h))
    palette = sheet.quantize(colors=64, method=Image.Quantize.MEDIANCUT)
    indexed = [im.quantize(palette=palette, dither=Image.Dither.NONE) for im in frames]
    indexed[0].save(
        OUT,
        save_all=True,
        append_images=indexed[1:],
        duration=durations,
        loop=0,
        optimize=True,
        disposal=2,
    )
    size = os.path.getsize(OUT)
    print(f"{OUT}: {len(frames)} frames, {sum(durations) / 1000:.1f} s, {frames[0].size[0]}x{frames[0].size[1]}, {size} bytes")
    if size > 5 * 1024 * 1024:
        raise SystemExit("GIF is over 5 MB")
    # Phone check: glyph height at a 390 CSS-px README column.
    phone_px = FS * (390 / W)
    print(f"font {FS}px, about {phone_px:.1f} CSS px tall when the GIF is shown 390 px wide")
    if len(sys.argv) > 1 and sys.argv[1] == "--png":
        dest = sys.argv[2]
        os.makedirs(dest, exist_ok=True)
        for i, im in enumerate(frames):
            im.save(os.path.join(dest, f"beat-{i:02d}.png"))
            small = im.resize((390, round(im.height * 390 / im.width)), Image.Resampling.LANCZOS)
            small.save(os.path.join(dest, f"phone-{i:02d}.png"))


if __name__ == "__main__":
    main()
