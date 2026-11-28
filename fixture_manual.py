"""Extract review drafts from text-layer DMX tables, without contacting Maestro."""
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore

from showlink import IntegrationError

MAX_PDF_BYTES = 12 * 1024 * 1024
MAX_PAGES = 120
PDF_SLOT = BoundedSemaphore(1)
MODE = re.compile(
    r"^\s*(\d{1,3})\s*[- ]*(?:dmx\s+)?(?:channels?|ch|kanalen?|kanal(?:en)?)(\d?)"
    r"(?:\s+(?:mode|modus))?(?:\s*\([^)]{1,30}\))?\s*:?\s*$", re.I,
)
BLOCK = re.compile(r"^\s*(?:channel|kanaal)\s+(\d{1,3})\s*[–—:-]\s*(\S.*)", re.I)
ROW = re.compile(r"^\s*([1-9]\d{0,2})\s{2,}(\S.*)")
VALUE = re.compile(r"^(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?(?=$|[ :,(])\s*:?\s*(.*)$")
RGBW = re.compile(r"\(R(\d+)\W+G(\d+)\W+B(\d+)\W+W(\d+)\)")
COMPAR = re.compile(r"compar\s*50", re.I)
SHARK = re.compile(r"shark beam fx one", re.I)
BEAMZ = re.compile(r"mhl[ -]*74", re.I)
BBP = re.compile(r"bbp\s*94", re.I)
NANO = re.compile(r"nano spot arc", re.I)
LASER = re.compile(r"cs-?1000rgb", re.I)
FOG = re.compile(r"\bzr25\b", re.I)
DETECTED = (
    (COMPAR, "Ayra", "Compar 50", "", "PARs"),
    (SHARK, "Showtec", "Shark Beam FX One", "45024", "Moving Heads"),
    (BEAMZ, "BeamZ", "MHL74", "150.518", "Moving Heads"),
    (BBP, "BeamZ", "BBP94 Battery Uplight Par", "150.589", "PARs"),
    (NANO, "LightmaXX", "Nano Spot ARC", "LIG0016092-000", "PARs"),
    (LASER, "Laserworld", "CS-1000RGB MK3", "", "Lasers"),
    (FOG, "JEM", "ZR25", "", "Atmospheric Effects"),
)


def columns(line):
    return re.split(r"\s{2,}", line.strip())


def range_row(text):
    match = VALUE.match(text)
    if not match:
        return None
    lo, hi = int(match[1]), int(match[2] or match[1])
    if lo > hi or hi > 255:
        return None
    raw = match[3].strip(" :")
    rgbw = RGBW.search(raw)
    record = {"low": lo, "high": hi, "label": (RGBW.sub("", raw).strip() or "Value")[:140]}
    if rgbw:
        record["rgbw"] = [int(v) for v in rgbw.groups()]
    return record


def label_from(function, description=""):
    name = re.sub(r"\s*\bCH\d+\s+must.*$", "", function, flags=re.I)
    name = re.sub(r"[: ,]*(?:0\s*-\s*100\s*%|slow\s*-\s*fast)\s*$", "", name, flags=re.I)
    colour = re.match(r"(red|green|blue|white|amber|uv)\b", description, re.I)
    if colour and name.lower() in ("", "colour", "color"):
        return colour[1].capitalize() if colour[1].lower() != "uv" else "UV"
    if not name:
        for prefix, label in (("RGBW Dimmer", "Master dimmer"), ("RGBW Strobe", "Strobe"),
                              ("Speed (", "Function speed")):
            if description.startswith(prefix):
                return label
    return name[:80] or None


def attribute_for(name, mode_count, model, ranges):
    name = name.lower().replace("colour", "color")
    if model.startswith("CS-1000"):
        return "STATIC", 0
    for colour, kind in (("red", "RED"), ("green", "GREEN"), ("blue", "BLUE"),
                         ("white", "WARM_WHITE"), ("amber", "AMBER"), ("uv", "UV")):
        if re.match(rf"^{colour}\b", name):
            return kind, None
    if "pan" in name and ("speed" not in name and "tilt" not in name):
        return ("PAN_FINE" if "fine" in name else "PAN"), None
    if "tilt" in name and ("speed" not in name and "pan" not in name):
        return ("TILT_FINE" if "fine" in name else "TILT"), None
    if "strobe" in name or "shutter" in name:
        # Choose only an explicitly open/idle range. The Shark's macros require the top open range.
        open_ranges = [r for r in ranges if re.match(r"shutter open|no (?:strobe|function)", r["label"], re.I)]
        if model == "Shark Beam FX One" and open_ranges:
            return "SHUTTER", open_ranges[-1]["high"]
        return "SHUTTER", open_ranges[0]["low"] if open_ranges else 0
    if "dimmer" in name or "dimming" in name:
        return "DIMMER", None
    if "zoom" in name:
        return "ZOOM", None
    if "fog output" in name:
        return "FOG", None
    if model == "Shark Beam FX One" and mode_count == 8 and "color macros" in name:
        if any("rgbw" in item for item in ranges):
            return "COLOR_WHEEL", None
    return "STATIC", 0


def zr_tables(text):
    """Read the vertically merged DMX cells in the JEM ZR series manual."""
    headed = re.compile(r"^\s*([12]) Channel Mode \(RECEIVE [12]C\)", re.I)
    limits = re.compile(r"(?<![\w%])(\d{1,3})\s*[-–]\s*(\d{1,3})(?![\w%])")
    modes = []
    current = channel = None
    for page, content in enumerate(text.split("\f"), 1):
        for line in content.splitlines():
            found = headed.match(line)
            if found:
                count = int(found[1])
                current = {"count": count, "name": f"{count} Channel (RECEIVE {count}C)", "channels": {}}
                modes.append(current)
                channel = None
                continue
            if not current or not (match := limits.search(line)):
                continue
            lo, hi = map(int, match.groups())
            if hi > 255 or lo > hi:
                continue
            count = len(current["channels"])
            if lo == 0 and count < current["count"] and (channel is None or channel["ranges"][-1]["high"] == 255):
                label = "Fog output" if count == 0 else "Control functions"
                channel = {"number": count + 1, "name": label, "page": page, "ranges": []}
                current["channels"][count + 1] = channel
            if channel is None:
                continue
            ranges = channel["ranges"]
            if not ranges or ranges[-1]["high"] + 1 == lo:
                comment = line[match.end():].strip()
                ranges.append({"low": lo, "high": hi, "label": columns(comment)[0][:140] or "See manual"})
            if ranges and ranges[-1]["high"] == 255 and len(current["channels"]) == current["count"]:
                current = channel = None
    return [mode for mode in modes if all(channel["ranges"][-1]["high"] == 255
                                          for channel in mode["channels"].values())]


def parse_tables(text, model):
    modes = []
    current = channel = None
    laser_chart = False
    for page, contents in enumerate(text.split("\f"), 1):
        if model.startswith("CS-1000"):
            if "DMX Chart" in contents:
                laser_chart = True
                current = {"name": "13 Channel", "count": 13, "channels": {}}
                modes.append(current)
                first = next(line for line in contents.splitlines() if "DMX Chart" in line)
                offset = first.index("DMX Chart") - 2
                if offset > 20:
                    contents = "\n".join(line[offset:] for line in contents.splitlines())
            if not laser_chart or not current:
                continue
        if model == "BBP94 Battery Uplight Par":
            # In some multilingual releases the chart's two headings are image labels.
            # Recognize the numbered, value-bearing rows on the chart page.
            has_chart = bool(re.search(r"^\s*10\s+Program speed\s+\d", contents, re.I | re.M))
            if not has_chart:
                continue
            current = channel = None
        lines = contents.splitlines()
        if model == "Nano Spot ARC":
            if "ENGLISH" not in contents[:160]:
                continue
            # The March 2019 chart vertically centres the channel 7 number inside a merged row.
            for i, line in enumerate(lines):
                if line.strip() == "7":
                    start = next((j for j in range(max(0, i - 4), i)
                                  if "DMX 8 Channel control" in lines[j]), None)
                    if start is not None:
                        lines[start] = "7    Function    " + lines[start].strip()
                        lines[i] = ""
        for line in lines:
            if len(line) > 400 or not line.strip():
                continue
            head = MODE.fullmatch(line)
            if head and 1 <= int(head[1]) <= 512:
                count = int(head[1])
                current = {"name": f"{count} Channel" + (f" {head[2]}" if head[2] else ""),
                           "count": count, "channels": {}}
                modes.append(current)
                channel = None
                continue
            block, row = BLOCK.match(line), ROW.match(line)
            if model == "BBP94 Battery Uplight Par" and row and int(row[1]) == 1 and (
                current is None or 1 in current["channels"]
            ):
                row_count = 10 if "master dimmer" in row[2].lower() else 6
                current = {"name": f"{row_count} Channel", "count": row_count, "channels": {}}
                modes.append(current)
            if current is None:
                continue
            if block or row:
                found = block or row
                number = int(found[1])
                values = columns(found[2])
                ranged = next(((i, v) for i, part in enumerate(values) if (v := range_row(part))), None) if row else None
                if row and not ranged and (len(values) < 2 or not any(ch.isalpha() for ch in values[0])):
                    continue
                if not 1 <= number <= current["count"] or number in current["channels"]:
                    continue
                name = label_from(values[0]) if not ranged or ranged[0] else None
                channel = {"number": number, "page": page, "name": name, "ranges": []}
                current["channels"][number] = channel
                if ranged:
                    at, value = ranged
                    if value["label"] == "Value" and at + 1 < len(values):
                        value = range_row(values[at] + " " + values[at + 1])
                    if name in (None, "Colour", "Color"):
                        channel["name"] = label_from(name or "", value["label"])
                        value["page"] = page
                    channel["ranges"].append(value)
                continue
            if channel is None:
                continue
            if model == "Shark Beam FX One" and re.search(r"\(0-255,\s*128-center\)", line) and not channel["ranges"]:
                channel["ranges"].append({"low": 0, "high": 255, "label": "Movement · centre 128"})
                continue
            if not line[0].isspace() and not range_row(line.strip()):
                continue
            parts = columns(line)
            ranged = next(((i, v) for i, part in enumerate(parts) if (v := range_row(part))), None)
            if ranged:
                at, value = ranged
                if at and not channel["name"]:
                    channel["name"] = label_from(parts[0])
                if value["label"] == "Value" and at + 1 < len(parts):
                    value = range_row(parts[at] + " " + parts[at + 1])
                if not channel["name"] or channel["name"] in ("Colour", "Color"):
                    channel["name"] = label_from(channel["name"] or "", value["label"])
                if not channel["ranges"] or value["low"] > channel["ranges"][-1]["high"]:
                    value["page"] = page
                    channel["ranges"].append(value)
            elif not channel["name"] and model == "MHL74" and re.fullmatch(
                r"TILT(?: Fine)?|Dimming|Auto Colour|Strobe|Sound active", parts[0], re.I
            ):
                channel["name"] = label_from(parts[0])
    return modes


def parse_manual(text):
    pages = text.split("\f")
    cover = "\n".join(pages[:3])
    known = next((item for item in DETECTED if item[0].search(cover)), None)
    manufacturer, model, part, category = known[1:] if known else ("", "", "", "")
    if model.startswith("CS-1000") and not re.search(r"mk\s*(?:iii|3)\b", text, re.I):
        raise IntegrationError("Check the exact CS-1000RGB revision before importing its chart.")
    candidates = zr_tables(text) if model == "ZR25" else parse_tables(text, model)
    parsed = []
    incomplete = []
    used = set()
    for mode in candidates:
        channels = mode["channels"]
        count = mode["count"]
        if not channels:
            continue
        if len(channels) != count or any(not channel["name"] for channel in channels.values()):
            incomplete.append(mode["name"])
            continue
        signature = (mode["name"], tuple(channels[i]["name"] for i in sorted(channels)))
        if signature in used:
            continue
        used.add(signature)
        for channel in channels.values():
            kind, default = attribute_for(channel["name"], count, model, channel["ranges"])
            channel.update(kind=kind, default=default)
        mode["channels"] = [channels[i] for i in range(1, count + 1)]
        parsed.append(mode)
    if not parsed:
        raise IntegrationError("No complete DMX table was found. Use a text PDF with numbered channel rows and mode headings.")
    warnings = ([f"Skipped incomplete tables: {', '.join(dict.fromkeys(incomplete))}."]
                if incomplete else [])
    if model == "Shark Beam FX One":
        warnings.append("The channel table and product specifications differ on tilt travel. Confirm travel on the fixture before calibration.")
    if model == "MHL74":
        warnings.append("Confirm part number and firmware. This manual may cover different modes than older MHL74 profiles.")
    if model.startswith("CS-1000"):
        warnings.append("This draft keeps the laser off. Check the exact hardware revision before using it.")
    return {"manufacturer": manufacturer, "name": model, "part": part, "category": category,
            "modes": parsed[:32], "warnings": warnings}


def extract_manual(pdf):
    if not pdf.startswith(b"%PDF-") or len(pdf) > MAX_PDF_BYTES:
        raise IntegrationError("Choose a PDF file up to 12 MB.")
    if not PDF_SLOT.acquire(blocking=False):
        raise IntegrationError("Another PDF is being read. Try again when it is finished.")
    try:
        with TemporaryDirectory(prefix="lightstage-manual-") as directory:
            source = Path(directory) / "manual.pdf"
            target = Path(directory) / "manual.txt"
            source.write_bytes(pdf)
            try:
                result = subprocess.run(
                    ["pdftotext", "-layout", "-f", "1", "-l", str(MAX_PAGES),
                     source.name, target.name], cwd=directory, timeout=12,
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    check=False,
                )
            except FileNotFoundError:
                raise IntegrationError("PDF import needs Poppler (pdftotext). See the Lightstage setup guide.") from None
            except subprocess.TimeoutExpired:
                raise IntegrationError("Reading the PDF took too long.") from None
            if result.returncode or not target.is_file() or target.stat().st_size > 2_000_000:
                raise IntegrationError("This PDF could not be read. Check that it is unlocked and has selectable text.")
            return parse_manual(target.read_text(encoding="utf-8", errors="replace"))
    finally:
        PDF_SLOT.release()
