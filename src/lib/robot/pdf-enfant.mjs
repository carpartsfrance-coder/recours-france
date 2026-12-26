/**
 * Lecteur de PDF, seul dans son processus.
 *
 * Reçoit un document sur l'entrée standard, rend son texte page par page sur la
 * sortie. Lancé par `pdf.ts` sans variables d'environnement, sans droit
 * d'écriture, avec une mémoire et un temps comptés : un document piégé ne peut
 * emporter que lui-même.
 */
const [pagesMax, texteMax] = process.argv.slice(2).map(Number);

// Rien ici n'a à parler au réseau.
for (const nom of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]) globalThis[nom] = undefined;

const morceaux = [];
for await (const m of process.stdin) morceaux.push(m);

const rendre = (o) => new Promise((ok) => process.stdout.write(JSON.stringify(o), ok));
try {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(Buffer.concat(morceaux)), {
    isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false, verbosity: 0, enableXfa: false,
  });
  const pages = [];
  let longueur = 0;
  for (let i = 1; i <= Math.min(pdf.numPages, pagesMax) && longueur < texteMax; i++) {
    const page = await pdf.getPage(i);
    const { items } = await page.getTextContent({ includeMarkedContent: false });
    let texte = "";
    let y = null;
    for (const it of items) {
      if (typeof it.str !== "string") continue;
      // Certains documents n'indiquent pas la fin des lignes : un changement de
      // hauteur en tient lieu.
      const hauteur = Math.round(it.transform?.[5] ?? 0);
      if (y !== null && Math.abs(hauteur - y) > 2 && !texte.endsWith("\n")) texte += "\n";
      texte += it.str + (it.hasEOL ? "\n" : "");
      y = hauteur;
    }
    longueur += texte.length;
    pages.push(texte);
    page.cleanup();
  }
  await rendre({ pages, total: pdf.numPages });
} catch (e) {
  await rendre({ erreur: String(e?.name ?? "erreur").slice(0, 60) });
}
process.exit(0);
