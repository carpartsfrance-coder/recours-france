/**
 * Un faux serveur de messagerie, pour essayer un vrai envoi sans écrire à personne.
 *
 * Il tient la même conversation que celui de l'hébergeur : accueil, passage en
 * chiffré, mot de passe, expéditeur, destinataires, message. Il n'écoute que cette
 * machine, ne transmet rien, et note tout pour que l'essai le contrôle ensuite.
 */
import { createServer, type AddressInfo, type Socket } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";

export type CourrielRecu = { expediteur: string; destinataires: string[]; brut: string };
export type FauxSmtp = {
  port: number;
  recus: CourrielRecu[];
  /** Chaque ordre reçu, sans le corps des messages, et s'il est passé en clair ou chiffré. */
  ordres: { ordre: string; chiffre: boolean }[];
  fermer: () => Promise<void>;
};

/** `inconnus` : les adresses que le serveur refuse, comme une boîte fermée. */
export async function ouvrirFauxSmtp(certificat: { key: string; cert: string }, inconnus: string[] = []): Promise<FauxSmtp> {
  const recus: CourrielRecu[] = [], ordres: FauxSmtp["ordres"] = [], prises = new Set<Socket>();

  const converser = (prise: Socket, chiffre: boolean) => {
    prises.add(prise);
    prise.on("error", () => undefined).setEncoding("utf8");
    let reste = "", corps: string[] | null = null, courriel: CourrielRecu = { expediteur: "", destinataires: [], brut: "" };
    const dire = (texte: string) => prise.write(`${texte}\r\n`);

    const obeir = (ordre: string) => {
      ordres.push({ ordre, chiffre });
      const verbe = ordre.split(/[ :]/)[0].toUpperCase(), adresse = /<(.*)>/.exec(ordre)?.[1] ?? "";
      if (verbe === "EHLO") return dire(`250-essai\r\n${chiffre ? "" : "250-STARTTLS\r\n"}250 AUTH PLAIN`);
      if (verbe === "STARTTLS") {
        dire("220 on chiffre");
        prise.removeAllListeners("data");
        return converser(new TLSSocket(prise, { isServer: true, secureContext: createSecureContext(certificat) }), true);
      }
      if (verbe === "AUTH") return dire("235 bienvenue");
      if (verbe === "MAIL") { courriel = { expediteur: adresse, destinataires: [], brut: "" }; return dire("250 noté"); }
      if (verbe === "RCPT" && inconnus.includes(adresse)) return dire("550 boîte inconnue");
      if (verbe === "RCPT") { courriel.destinataires.push(adresse); return dire("250 noté"); }
      if (verbe === "DATA") { corps = []; return dire("354 j'écoute"); }
      return dire(verbe === "QUIT" ? "221 au revoir" : "250 noté");
    };

    prise.on("data", (morceau: string) => {
      const lignes = (reste + morceau).split("\r\n");
      reste = lignes.pop()!;
      for (const ligne of lignes) {
        if (!corps) obeir(ligne);
        else if (ligne !== ".") corps.push(ligne.replace(/^\.\./, "."));
        else { recus.push({ ...courriel, brut: corps.join("\r\n") }); corps = null; dire("250 reçu"); }
      }
    });
  };

  const serveur = createServer((prise) => { converser(prise, false); prise.write("220 essai\r\n"); });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  return {
    port: (serveur.address() as AddressInfo).port, recus, ordres,
    fermer: () => new Promise((ok) => { for (const p of prises) p.destroy(); serveur.close(() => ok()); }),
  };
}
