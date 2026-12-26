import Link from "next/link";
import { adressePage, numerosAffiches } from "@/lib/pagination";

/**
 * Les pages d'une liste, en vrais liens.
 *
 * Précédente, suivante, puis les numéros voisins et les nombres ronds. Tout se
 * lit et se suit sans JavaScript, depuis n'importe quelle page, dans les deux
 * sens.
 */
export function Pagination({ chemin, page, pages, quoi }: { chemin: string; page: number; pages: number; quoi: string }) {
  if (pages <= 1) return null;
  const numeros = numerosAffiches(page, pages);
  return (
    <nav className="rfa-pages" aria-label={`Pages : ${quoi}`}>
      {page > 1 ? <Link className="rfa-pages__sens" href={adressePage(chemin, page - 1)} rel="prev" prefetch={false}>Page précédente</Link> : null}
      <ol>
        {numeros.map((n, i) => (
          <li key={n} className={i > 0 && n - numeros[i - 1] > 1 ? "rfa-pages__saut" : undefined}>
            {n === page ? <span aria-current="page"><span className="rf-vh">Page </span>{n}</span> : <Link href={adressePage(chemin, n)} prefetch={false}><span className="rf-vh">Page </span>{n}</Link>}
          </li>
        ))}
      </ol>
      {page < pages ? <Link className="rfa-pages__sens" href={adressePage(chemin, page + 1)} rel="next" prefetch={false}>Page suivante</Link> : null}
    </nav>
  );
}
