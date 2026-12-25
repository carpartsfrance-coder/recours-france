/**
 * Texte d'un PDF trouvé chez un tiers.
 *
 * Un PDF est un programme déguisé en document : trois cents kilooctets peuvent
 * se déplier en un gigaoctet, une page peut boucler. La lecture se fait donc
 * dans un processus jetable, surveillé de l'extérieur — temps, mémoire, pages —
 * et tué au premier dépassement.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type TextePdf = { pages: string[]; total: number } | { motif: string };

const ENFANT = path.join(process.cwd(), "src/lib/robot/pdf-enfant.mjs");

export type LimitesPdf = { delaiMs?: number; memoireMo?: number; pages?: number; texte?: number; octets?: number };

export async function lirePdf(octets: Buffer, l: LimitesPdf = {}): Promise<TextePdf> {
  const { delaiMs = 20_000, memoireMo = 400, pages = 60, texte = 600_000, octets: maximum = 15_000_000 } = l;
  if (octets.length > maximum) return { motif: "document trop volumineux" };
  if (octets.subarray(0, 1024).indexOf("%PDF-") < 0) return { motif: "ce n’est pas un PDF" };
  if (!existsSync(ENFANT)) return { motif: "lecteur de PDF absent de cette installation" };

  const racine = process.cwd();
  const droits = process.allowedNodeEnvironmentFlags.has("--permission")
    ? ["--permission", `--allow-fs-read=${path.join(racine, "node_modules/unpdf")}`, `--allow-fs-read=${path.join(racine, "src/lib/robot")}`]
    : [];
  return new Promise((ok) => {
    const enfant = spawn(process.execPath, [...droits, "--no-warnings", `--max-old-space-size=${Math.round(memoireMo * 0.6)}`, ENFANT, String(pages), String(texte)], {
      // Ni base, ni clés, ni secrets : l'enfant n'hérite de rien.
      env: {} as NodeJS.ProcessEnv, cwd: path.dirname(ENFANT), stdio: ["pipe", "pipe", "ignore"],
    });
    let fini = false;
    const sortie: Buffer[] = [];
    let recu = 0;
    const rendre = (r: TextePdf) => {
      if (fini) return;
      fini = true;
      clearTimeout(minuteur);
      clearInterval(veille);
      enfant.kill("SIGKILL");
      ok(r);
    };
    const minuteur = setTimeout(() => rendre({ motif: "lecture trop longue" }), delaiMs);
    // La limite de mémoire de Node ne compte pas les tampons : c'est justement
    // là que se déplie un document piégé. On regarde donc la mémoire réelle.
    const veille = setInterval(async () => {
      const statm = await readFile(`/proc/${enfant.pid}/statm`, "utf8").catch(() => null);
      if (statm && (Number(statm.split(" ")[1]) * 4096) / 1e6 > memoireMo) rendre({ motif: "document trop lourd une fois ouvert" });
    }, 100);
    enfant.on("error", () => rendre({ motif: "lecteur de PDF indisponible" }));
    enfant.stdin.on("error", () => undefined);
    enfant.stdout.on("data", (m: Buffer) => {
      recu += m.length;
      if (recu > texte * 8) return rendre({ motif: "texte trop long" });
      sortie.push(m);
    });
    enfant.on("close", () => {
      try {
        const r = JSON.parse(Buffer.concat(sortie).toString("utf8")) as { pages?: string[]; total?: number; erreur?: string };
        if (r.erreur || !r.pages) return rendre({ motif: r.erreur === "PasswordException" ? "document protégé par un mot de passe" : "document illisible" });
        // Une image numérisée n'a pas de texte : on le dit, on ne devine pas.
        if (r.pages.join("").replace(/\s/g, "").length < 40) return rendre({ motif: "document sans texte (image numérisée)" });
        rendre({ pages: r.pages, total: r.total ?? r.pages.length });
      } catch {
        rendre({ motif: "document illisible" });
      }
    });
    enfant.stdin.end(octets);
  });
}
