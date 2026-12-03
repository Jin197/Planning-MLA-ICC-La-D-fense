import type { Metadata } from "next";
import { Card, CardBody, CardHeader } from "@/components/ui/primitives";
import { getAuthProvider } from "@/server/auth";
import { FormulaireReinitialisation } from "./formulaire";

export const metadata: Metadata = { title: "Nouveau mot de passe" };

export default async function PageReinitialisation({
  searchParams,
}: {
  searchParams: Promise<{ jeton?: string }>;
}) {
  const params = await searchParams;
  /*
   * Avec un lien de recuperation, c'est la session ouverte par ce lien qui
   * designe le compte : demander un jeton en plus n'aurait pas de sens.
   */
  const parLien = getAuthProvider().resetStyle === "lien";

  return (
    <Card>
      <CardHeader
        niveau={1}
        titre="Nouveau mot de passe"
        sousTitre={
          parLien
            ? "Vous etes arrive par le lien recu par email. Choisissez votre nouveau mot de passe."
            : undefined
        }
      />
      <CardBody>
        <FormulaireReinitialisation
          jeton={params.jeton ?? ""}
          demanderLeJeton={!parLien}
        />
      </CardBody>
    </Card>
  );
}
