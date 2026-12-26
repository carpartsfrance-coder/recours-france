"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";

/**
 * Un formulaire qui garde ce qu'on y a écrit.
 *
 * React vide les champs dès que l'action a répondu, même quand elle refuse : la
 * personne perdait tout son texte pour une case oubliée. Ici, la saisie reste
 * jusqu'à ce que la demande soit acceptée.
 *
 * `action` reste posée sur la balise : sans JavaScript, le formulaire part
 * comme un formulaire ordinaire.
 */
export function useFormulaire<E extends { succes?: boolean }>(action: (etat: E, donnees: FormData) => Promise<E>, depart: Awaited<E>) {
  const [etat, envoyer, enCours] = useActionState<E, FormData>(action, depart);
  const balise = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (etat.succes) balise.current?.reset();
  }, [etat]);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const donnees = new FormData(e.currentTarget);
    // Le bouton cliqué dit la décision ; les navigateurs anciens ne le joignent pas d'eux-mêmes.
    const bouton = (e.nativeEvent as SubmitEvent).submitter;
    if (bouton instanceof HTMLButtonElement && bouton.name) donnees.set(bouton.name, bouton.value);
    startTransition(() => envoyer(donnees));
  };

  return { etat, enCours, formulaire: { ref: balise, action: envoyer, onSubmit } };
}
