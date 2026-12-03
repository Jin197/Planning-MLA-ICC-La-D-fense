import type { Metadata } from "next";
import { Card, CardBody, CardHeader } from "@/components/ui/primitives";
import Link from "next/link";
import { getAuthProvider } from "@/server/auth";
import { FormulaireVerification } from "./formulaire";

export const metadata: Metadata = { title: "Verifier mon email" };

export default async function PageVerification({
  searchParams,
}: {
  searchParams: Promise<{ jeton?: string }>;
}) {
  const params = await searchParams;
  // Quand le fournisseur envoie lui-meme le lien, il n'y a aucun jeton a
  // recopier : la page se contente d'expliquer ou regarder.
  const parLien = getAuthProvider().sendsAccountEmails;

  return (
    <Card>
      <CardHeader
        niveau={1}
        titre="Verifier mon email"
        sousTitre="La verification est necessaire pour creer une communaute."
      />
      <CardBody className="space-y-4">
        {parLien ? (
          <>
            <p className="text-sm">
              Un email de confirmation vous a ete envoye. Ouvrez le lien
              qu&apos;il contient : vous serez ramene ici, connecte.
            </p>
            <p className="text-sm text-nuit-doux">
              Rien recu ? Regardez vos indesirables, puis recommencez
              l&apos;inscription avec la meme adresse : un nouveau lien vous
              sera envoye.
            </p>
            <p className="text-sm">
              <Link href="/connexion" className="text-accent underline">
                Retour a la connexion
              </Link>
            </p>
          </>
        ) : (
          <>
            <FormulaireVerification jeton={params.jeton ?? ""} />
            <p className="text-sm text-nuit-doux">
              Aucun fournisseur d&apos;email n&apos;est configure. Les jetons en
              attente sont listes dans la{" "}
              <Link href="/dev/boite-mail" className="text-accent underline">
                boite de developpement
              </Link>
              .
            </p>
          </>
        )}
      </CardBody>
    </Card>
  );
}
