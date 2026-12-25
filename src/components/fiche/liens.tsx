import Link from "next/link";
import { prisma } from "@/lib/db";
import type { Lecture } from "@/lib/publication/lire";
import { liensDe } from "@/lib/publication/liens";
import type { ContenuBoutique, ContenuEntreprise } from "@/lib/publication/types";
import { typo } from "@/lib/typographie";

/**
 * D'autres fiches utiles : un service client du même secteur, une société tout
 * près. Ce n'est ni un classement ni une comparaison, et la page le dit.
 */
export async function LiensUtiles({ fiche }: { fiche: Lecture<ContenuEntreprise | ContenuBoutique> }) {
  const blocs = await liensDe(prisma, fiche);
  if (!blocs.length) return null;
  return (
    <nav className="rff-voisins" aria-label="Autres fiches utiles">
      {blocs.map((b) => (
        <div key={b.titre}>
          <h2 className="rff-h3">{typo(b.titre)}</h2>
          <ul>
            {b.liens.map((l) => (
              <li key={l.chemin}><Link href={l.chemin} prefetch={false}>{typo(l.ancre)}</Link>{l.detail ? <span className="rff-source"> · {typo(l.detail)}</span> : null}</li>
            ))}
          </ul>
        </div>
      ))}
      <p className="rff-source">{typo("Ces liens suivent un ordre fixe. Ils ne disent rien des entreprises citées.")}</p>
    </nav>
  );
}
