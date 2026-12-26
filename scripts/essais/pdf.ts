/** Fabrique de petits PDF valides, pour les tests. */
import { deflateSync } from "node:zlib";

function assembler(objets: (string | Buffer)[]): Buffer {
  const morceaux: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const positions: number[] = [];
  let taille = morceaux[0].length;
  objets.forEach((o, i) => {
    positions.push(taille);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(o) ? o : Buffer.from(o, "latin1"), Buffer.from("\nendobj\n")]);
    morceaux.push(b);
    taille += b.length;
  });
  const table = positions.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("");
  morceaux.push(Buffer.from(`xref\n0 ${objets.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${taille}\n%%EOF\n`));
  return Buffer.concat(morceaux);
}

const flux = (contenu: Buffer) => Buffer.concat([Buffer.from(`<< /Length ${contenu.length} /Filter /FlateDecode >>\nstream\n`), contenu, Buffer.from("\nendstream")]);

export function pdf(pages: string[][]): Buffer {
  const objets: (string | Buffer)[] = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  const ids: number[] = [];
  for (const brutes of pages) {
    // Une ligne trop longue sortirait de la page, et le lecteur l'ignorerait.
    const lignes = brutes.flatMap((l) => l.match(/.{1,92}(?:\s|$)/g)?.map((x) => x.trim()) ?? [l]);
    // Windows-1252 : l'apostrophe courbe et le tiret long n'existent pas en latin1.
    const texte = (s: string) => s.replace(/[’‘]/g, "'").replace(/[–—]/g, "-").replace(/œ/g, "oe").replace(/([\\()])/g, "\\$1");
    const contenu = `BT /F1 11 Tf 50 780 Td 15 TL ${lignes.map((l) => `(${texte(l)}) Tj T*`).join("\n")} ET`;
    objets.push(flux(deflateSync(Buffer.from(contenu, "latin1"))));
    objets.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${objets.length} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    ids.push(objets.length);
  }
  objets[1] = `<< /Type /Pages /Kids [${ids.map((i) => `${i} 0 R`).join(" ")}] /Count ${ids.length} >>`;
  return assembler(objets);
}

/** Quelques centaines de kilooctets qui se déplient en centaines de mégaoctets. */
export function pdfPiege(mo: number): Buffer {
  const contenu = deflateSync(Buffer.alloc(mo * 1_000_000, 0x20), { level: 9 });
  return assembler([
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [4 0 R] /Count 1 >>", flux(contenu),
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 3 0 R /Resources << >> >>",
  ]);
}
