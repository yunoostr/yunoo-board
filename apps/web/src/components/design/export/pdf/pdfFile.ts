/** The parts of a PDF file, and how they are written down. It knows nothing of drawings. */

/** Another part of the same file. */
export type PdfRef = `${number} 0 R`;

/** Without an exponent, which PDF does not read. */
export const num = (value: number): string => {
  const rounded = Math.round(value * 1e6) / 1e6;
  return rounded === 0 ? "0" : rounded.toFixed(6).replace(/\.?0+$/, "");
};
/** With more digits, for what a length is multiplied by. */
export const exact = (value: number) =>
  value === 0 ? "0" : value.toFixed(10).replace(/\.?0+$/, "");
export const nums = (...values: ReadonlyArray<number>) => values.map(num).join(" ");

/** A text as digits: whatever it holds, nothing in it can end it. */
export const pdfText = (text: string) => {
  let digits = "FEFF";
  for (let at = 0; at < text.length; at++) {
    digits += text.charCodeAt(at).toString(16).padStart(4, "0");
  }
  return `<${digits.toUpperCase()}>`;
};

const encoder = new TextEncoder();

async function deflated(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function pdfFile() {
  const parts: Array<ReadonlyArray<string | Uint8Array<ArrayBuffer>> | undefined> = [];
  const reserve = (): PdfRef => `${parts.push(undefined)} 0 R`;
  const fill = (ref: PdfRef, ...content: ReadonlyArray<string | Uint8Array<ArrayBuffer>>) => {
    parts[Number.parseInt(ref, 10) - 1] = content;
  };
  const add = (...content: ReadonlyArray<string | Uint8Array<ArrayBuffer>>): PdfRef => {
    const ref = reserve();
    fill(ref, ...content);
    return ref;
  };
  return {
    /** A place for a part that others name before it is known. */
    reserve,
    fill,
    add,
    /** `settings` are the entries of its dictionary, without its length. */
    stream: async (settings: string, content: string | Uint8Array<ArrayBuffer>) => {
      const packed = await deflated(
        typeof content === "string" ? encoder.encode(content) : content,
      );
      return add(
        `<<${settings}/Filter/FlateDecode/Length ${packed.length}>>stream\n`,
        packed,
        "\nendstream",
      );
    },
    finish: (root: PdfRef, info: PdfRef): Blob => {
      const written: Array<Uint8Array<ArrayBuffer>> = [];
      let length = 0;
      const write = (content: string | Uint8Array<ArrayBuffer>) => {
        const bytes = typeof content === "string" ? encoder.encode(content) : content;
        written.push(bytes);
        length += bytes.length;
      };
      write("%PDF-1.7\n%");
      // Says to whatever moves the file that it is no text.
      write(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
      const places = parts.map((content, index) => {
        if (content === undefined) throw new Error("A part of the PDF was never made");
        const place = length;
        write(`${index + 1} 0 obj\n`);
        content.forEach(write);
        write("\nendobj\n");
        return `${String(place).padStart(10, "0")} 00000 n \n`;
      });
      const table = length;
      const count = parts.length + 1;
      write(`xref\n0 ${count}\n0000000000 65535 f \n${places.join("")}`);
      write(`trailer\n<</Size ${count}/Root ${root}/Info ${info}>>\nstartxref\n${table}\n%%EOF\n`);
      return new Blob(written, { type: "application/pdf" });
    },
  };
}
export type PdfFile = ReturnType<typeof pdfFile>;
