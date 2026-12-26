/**
 * Un relais entre un programme et la base, sur cette machine.
 *
 * Il sert à deux choses : provoquer une panne sans arrêter la base, et compter ce
 * qui passe sur le fil, avec le délai d'une liaison lointaine si on le demande.
 */
import { connect, createServer, type Socket } from "node:net";

export type Etat = "normale" | "coupée" | "muette" | "lente";
export type Relais = {
  url: string;
  /** Ce qui a traversé depuis l'ouverture, en octets. */
  octets: { envoyes: number; recus: number };
  passer(etat: Etat): Promise<void>;
  fermer(): Promise<void>;
};

export async function ouvrirRelais(base: URL, { delaiMs = 0, lenteurMs = 300 }: { delaiMs?: number; lenteurMs?: number } = {}): Promise<Relais> {
  let etat: Etat = "normale";
  const octets = { envoyes: 0, recus: 0 };
  const paires = new Set<[Socket, Socket]>();
  /** Les échanges pris dans un silence sont perdus pour toujours, sans que personne ne raccroche. */
  const perdues = new WeakSet<Socket>();
  const traverser = (de: Socket, vers: Socket, compter: (n: number) => void) =>
    de.on("data", (morceau) => {
      if (perdues.has(de)) return;
      compter(morceau.length);
      const attente = etat === "lente" ? lenteurMs : delaiMs;
      if (attente) setTimeout(() => vers.writable && vers.write(morceau), attente);
      else if (vers.writable) vers.write(morceau);
    });
  const serveur = createServer((client) => {
    const pg = connect(Number(base.port || 5432), base.hostname);
    const paire: [Socket, Socket] = [client, pg];
    paires.add(paire);
    if (etat === "muette") for (const x of paire) perdues.add(x);
    const finir = () => { paires.delete(paire); client.destroy(); pg.destroy(); };
    for (const s of paire) s.on("error", finir).on("close", finir);
    traverser(client, pg, (n) => { octets.envoyes += n; });
    traverser(pg, client, (n) => { octets.recus += n; });
  });
  const ecouter = (port: number) => new Promise<number>((r) => serveur.listen(port, "127.0.0.1", () => r((serveur.address() as { port: number }).port)));
  const port = await ecouter(0);
  const u = new URL(base);
  u.hostname = "127.0.0.1";
  u.port = String(port);
  const fermer = async () => {
    const ferme = new Promise((r) => serveur.close(r));
    for (const [a, b] of [...paires]) { a.destroy(); b.destroy(); }
    await ferme;
  };
  return {
    url: u.toString(),
    octets,
    fermer,
    async passer(nouvel) {
      const coupee = etat === "coupée";
      if (nouvel === "coupée" && !coupee) await fermer();
      if (nouvel !== "coupée" && coupee) await ecouter(port);
      // Le pire des cas : la base est remplacée par une autre. Les anciennes
      // connexions ne sont pas coupées, elles ne répondront simplement plus jamais.
      if (nouvel === "muette") for (const paire of paires) for (const x of paire) perdues.add(x);
      etat = nouvel;
    },
  };
}
