import { PDFDocument, PDFName, StandardFonts, decodePDFRawStream } from "pdf-lib";
import bwip from "bwip-js";

// Delhivery's 4R template clips the order barcode at the page edge.
// Only repair this template; keep the carrier AWB, routing and invoice intact.
export async function layoutShippingLabel(bytes, orderId) {
  if (!/^[a-f0-9-]{36}$/i.test(orderId)) return bytes;
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const [page] = doc.getPages();
    if (doc.getPageCount() !== 1 || page.getWidth() !== 288 || page.getHeight() !== 432) return bytes;
    const objects = page.node.Resources().lookup(PDFName.of("XObject"));
    const ref = objects?.get(PDFName.of("GOFPDITPL0"));
    if (!ref) return bytes;
    const form = doc.context.lookup(ref);
    const source = Buffer.from(decodePDFRawStream(form).decode()).toString("latin1");
    const start = source.indexOf("q\n71.875 1493.75 1128.125 231.25 re\nW* n");
    const end = source.indexOf("q\n0 0 1200 1800 re\nW* n", start);
    if (start < 0 || end <= start || !source.includes("21 472 343 1 re")) return bytes;

    // Check the embedded UUID before rebuilding the missing Code 128 bars.
    const footer = source.slice(start, end);
    const glyphs = footer.match(/54 Tm\s*<([0-9a-f]+)> Tj/i)?.[1];
    const reference = glyphs?.match(/.{4}/g)?.map(hex =>
      String.fromCharCode(parseInt(hex, 16) + 29)).join("");
    // The template can truncate the printed UUID as well as the barcode.
    if (!reference || reference.length < 32 || !orderId.startsWith(reference)) return bytes;
    const [{ sbs }] = bwip.raw({ bcid: "code128", text: orderId });
    const bars = [...footer.matchAll(/^(\d+) 0 (\d+) 38 re$/gm)];
    if (bars.length < 50) return bytes;

    // The return address is a separate text layer. Center it above the bars.
    const address = source.slice(end);
    if (!address.includes("224.5 487 Tm") || !address.trim().endsWith("Q")) return bytes;
    const repaired = source.slice(0, start) + "q\n1 0 0 1 -312.5 0 cm\n" + address + "\nQ\n";
    const replacement = doc.context.flateStream(Buffer.from(repaired, "latin1"));
    for (const [key, value] of form.dict.entries()) {
      if (!["/Filter", "/Length", "/DecodeParms"].includes(key.toString())) {
        replacement.dict.set(key, value);
      }
    }
    doc.context.assign(ref, replacement);

    const unit = 236 / sbs.reduce((sum, width) => sum + width, 0);
    let x = 26;
    sbs.forEach((width, index) => {
      if (index % 2 === 0) page.drawRectangle({ x, y: 28, width: width * unit, height: 24 });
      x += width * unit;
    });
    const font = await doc.embedFont(StandardFonts.CourierBold);
    page.drawText(orderId, {
      x: (288 - font.widthOfTextAtSize(orderId, 9)) / 2, y: 17, size: 9, font,
    });
    return Buffer.from(await doc.save());
  } catch {
    // Never block printing for a different or unsupported provider PDF.
    return bytes;
  }
}
