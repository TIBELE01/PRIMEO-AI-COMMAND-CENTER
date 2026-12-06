import {
  Alert,
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Checkbox,
  EmptyState,
  Icon,
  iconNames,
  PageHeader,
  ProgressBar,
  Select,
  Skeleton,
  SkeletonText,
  Spinner,
  StatCard,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextField,
  Textarea,
  type Tone,
} from "@primeo/ui";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import {
  MenuDemo,
  OverlayDemo,
  PaginationDemo,
  TabsDemo,
  ToastDemo,
} from "@/components/design-system/interactive-demos";

export const metadata: Metadata = { title: "Design system" };

const BRAND = [
  { name: "Bleu Primeo", value: "#0055FF", className: "bg-brand-blue" },
  { name: "Bleu interface", value: "#1056E0", className: "bg-primary-600" },
  { name: "Orange Primeo", value: "#FF6600", className: "bg-orange-500" },
  { name: "Bleu nuit", value: "#0B1B3A", className: "bg-night-900" },
];

const ROLES = [
  ["canvas", "bg-canvas"],
  ["surface", "bg-surface"],
  ["line", "bg-line"],
  ["ink", "bg-ink"],
  ["muted", "bg-muted"],
  ["brand", "bg-brand"],
  ["accent", "bg-accent"],
  ["success", "bg-success"],
  ["warning", "bg-warning"],
  ["danger", "bg-danger"],
] as const;

const TONES: Array<[Tone, string]> = [
  ["neutral", "Brouillon"],
  ["brand", "En cours"],
  ["warning", "En attente de validation"],
  ["success", "Terminée"],
  ["danger", "Échec"],
  ["accent", "Prioritaire"],
];

const SECTIONS = [
  ["fondations", "Fondations"],
  ["actions", "Actions"],
  ["formulaires", "Formulaires"],
  ["navigation", "Navigation"],
  ["retours", "Retours et états"],
  ["donnees", "Données"],
  ["surfaces", "Surfaces et fenêtres"],
] as const;

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-24 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight text-ink">
          {title}
        </h2>
        <p className="text-sm leading-relaxed text-muted">{description}</p>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">{children}</div>
    </section>
  );
}

function Demo({
  title,
  use,
  wide = false,
  children,
}: {
  title: string;
  /** Quand l'utiliser. */
  use: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Card className={wide ? "lg:col-span-2" : undefined}>
      <CardHeader title={title} description={use} />
      <CardBody>{children}</CardBody>
    </Card>
  );
}

/** Référence vivante du design system : chaque composant, son usage et un exemple (sans données réelles). */
export default function DesignSystemPage() {
  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Référence"
        title="Design system Primeo"
        description="Couleurs, typographie et composants de @primeo/ui. Les contenus ci-dessous sont des exemples ; tout est utilisable au clavier et lisible par les lecteurs d’écran."
      />

      <nav aria-label="Sommaire de la page" className="-mt-4 flex flex-wrap gap-2">
        {SECTIONS.map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            className="rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm font-medium text-muted transition hover:border-line-strong hover:text-ink"
          >
            {label}
          </a>
        ))}
      </nav>

      {/* ------------------------------------------------------------------ */}
      <Section
        id="fondations"
        title="Fondations"
        description="Charte graphique Primeo : couleurs, typographie, icônes."
      >
        <Demo
          title="Couleurs de marque"
          use="Reprises de la plateforme Primeo (logo, interfaces existantes)."
          wide
        >
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {BRAND.map((color) => (
              <div key={color.name} className="flex flex-col gap-2">
                <span className={`h-16 rounded-md ring-1 ring-line ${color.className}`} />
                <span className="text-sm font-medium">{color.name}</span>
                <span className="font-mono text-xs text-subtle">{color.value}</span>
              </div>
            ))}
          </div>
        </Demo>

        <Demo
          title="Rôles de couleur"
          use="Les composants n’utilisent que ces rôles ; ils s’adaptent au mode sombre."
        >
          <div className="grid grid-cols-2 gap-3">
            {ROLES.map(([name, className]) => (
              <div key={name} className="flex items-center gap-2.5">
                <span className={`h-8 w-8 shrink-0 rounded-sm ring-1 ring-line ${className}`} />
                <span className="font-mono text-xs text-muted">{name}</span>
              </div>
            ))}
          </div>
        </Demo>

        <Demo title="Typographie" use="Inter ; chiffres tabulaires pour les données.">
          <div className="flex flex-col gap-2.5">
            <p className="text-3xl font-semibold tracking-tight">Titre de page</p>
            <p className="text-xl font-semibold tracking-tight">Titre de section</p>
            <p className="text-base font-semibold">Titre de carte</p>
            <p className="text-base leading-relaxed text-muted">
              Texte courant, interligne confortable.
            </p>
            <p className="text-sm text-muted">Texte secondaire</p>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-ink">
              Surtitre
            </p>
            <p className="tabular text-2xl font-semibold">1 284 560 € · 98,4 %</p>
          </div>
        </Demo>

        <Demo
          title="Icônes"
          use="Icon : tracé de 1,75 px, couleur du texte ; décorative sauf si `label` est fourni."
          wide
        >
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-7">
            {iconNames.map((name) => (
              <li
                key={name}
                className="flex flex-col items-center gap-2 rounded-md border border-line px-2 py-3"
              >
                <Icon name={name} className="h-6 w-6 text-ink" />
                <span className="font-mono text-[11px] text-subtle">{name}</span>
              </li>
            ))}
          </ul>
        </Demo>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="actions" title="Actions" description="Déclencher une action ou une navigation.">
        <Demo
          title="Button"
          use="Action principale (primary), secondaire, discrète (ghost) ou destructive (danger)."
        >
          <div className="flex flex-wrap items-center gap-3">
            <Button>Principal</Button>
            <Button variant="secondary">Secondaire</Button>
            <Button variant="ghost">Discret</Button>
            <Button variant="danger">Refuser</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm">Petit</Button>
            <Button size="lg">Grand</Button>
            <Button loading>Envoi…</Button>
            <Button disabled>Désactivé</Button>
          </div>
        </Demo>

        <Demo
          title="Badge et StatusDot"
          use="Statut d’une mission, d’une validation, d’une priorité."
        >
          <div className="flex flex-wrap gap-2">
            {TONES.map(([tone, label]) => (
              <Badge key={tone} tone={tone} dot>
                {label}
              </Badge>
            ))}
          </div>
        </Demo>

        <Demo
          title="Menu déroulant"
          use="DropdownMenu : actions groupées. Flèches, Début, Fin, Échap ; se ferme au clic extérieur."
        >
          <div>
            <MenuDemo />
          </div>
        </Demo>

        <Demo
          title="Avatar et Spinner"
          use="Identité d’un utilisateur ou d’un agent ; chargement ponctuel."
        >
          <div className="flex items-center gap-4">
            <Avatar name="Marie Dupont" size="sm" />
            <Avatar name="Directeur Financier" />
            <Avatar name="Primeo" size="lg" />
            <Spinner className="h-5 w-5 text-brand" />
          </div>
        </Demo>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        id="formulaires"
        title="Formulaires"
        description="Saisie : libellé, aide et erreur toujours reliés au champ."
      >
        <Demo
          title="TextField, Select, Textarea"
          use="Libellé visible obligatoire ; `hint` pour l’aide, `error` pour la validation."
        >
          <TextField label="Titre de la mission" placeholder="Ex. Stratégie d'acquisition T1" />
          <Select label="Priorité" defaultValue="normal" hint="Détermine l’ordre de traitement.">
            <option value="low">Basse</option>
            <option value="normal">Normale</option>
            <option value="high">Haute</option>
            <option value="critical">Critique</option>
          </Select>
          <Textarea label="Consignes" hint="Décrivez le résultat attendu." />
          <TextField label="Budget" defaultValue="abc" error="Saisissez un montant valide." />
        </Demo>

        <Demo
          title="Checkbox et Switch"
          use="Case à cocher pour un choix dans un formulaire ; interrupteur pour un réglage appliqué aussitôt."
        >
          <Checkbox
            label="Recevoir les alertes critiques"
            description="Par e-mail, en plus de l’application."
            defaultChecked
          />
          <Checkbox label="Accepter les conditions" error="Cette case doit être cochée." />
          <Switch label="Rapport quotidien" description="Chaque matin à 8 h." defaultChecked />
          <Switch label="Mode maintenance" description="Suspend l’exécution des agents." />
        </Demo>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        id="navigation"
        title="Navigation"
        description="Se repérer et passer d’une vue à l’autre."
      >
        <Demo
          title="Tabs"
          use="Vues d’une même page. Flèches gauche/droite, Début, Fin ; défile sur mobile."
          wide
        >
          <TabsDemo />
        </Demo>

        <Demo
          title="Breadcrumb"
          use="Fil d’Ariane : position dans l’arborescence ; la page courante n’est pas un lien."
        >
          <Breadcrumb
            label="Fil d'Ariane de l'exemple"
            items={[
              { label: "Tableau de bord", href: "/" },
              { label: "Missions", href: "/missions" },
              { label: "M-2026-000001" },
            ]}
          />
        </Demo>

        <Demo
          title="Pagination"
          use="Longues listes. Sur mobile : Précédent, Suivant et la position."
        >
          <PaginationDemo />
        </Demo>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        id="retours"
        title="Retours et états"
        description="Informer : message, notification, avancement, chargement, vide."
      >
        <Demo
          title="Alert"
          use="Message permanent dans la page (information, succès, attention, erreur)."
        >
          <Alert tone="info">Une information neutre.</Alert>
          <Alert tone="success">L’opération a réussi.</Alert>
          <Alert tone="warning" title="Validation requise">
            Cette action nécessite votre approbation.
          </Alert>
          <Alert tone="danger">L’opération a échoué.</Alert>
        </Demo>

        <Demo
          title="Toast"
          use="Notification temporaire (ToastProvider + useToast). Annoncée aux lecteurs d’écran ; l’erreur reste affichée."
        >
          <ToastDemo />
        </Demo>

        <Demo title="ProgressBar" use="Avancement d’une mission, atteinte d’un objectif.">
          <ProgressBar label="Mission « Stratégie d'acquisition »" value={45} showValue />
          <ProgressBar label="Objectif trimestriel" value={92} tone="success" showValue />
          <ProgressBar label="Budget IA consommé" value={78} tone="warning" showValue />
        </Demo>

        <Demo
          title="Skeleton"
          use='Chargement d’une page ou d’un bloc. À regrouper dans un conteneur `role="status"`.'
        >
          <div className="flex flex-col gap-4">
            <Skeleton className="h-6 w-40" />
            <SkeletonText lines={3} />
          </div>
        </Demo>

        <Demo
          title="EmptyState"
          use="Liste vide, module à venir, erreur ou 404 (`headingLevel={1}` si l’état occupe la page)."
          wide
        >
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="rounded-md border border-dashed border-line-strong">
              <EmptyState
                icon="inbox"
                title="Aucune mission"
                description="Créez votre première mission pour la confier à un directeur."
                actions={<Button size="sm">Nouvelle mission</Button>}
              />
            </div>
            <div className="rounded-md border border-dashed border-line-strong">
              <EmptyState
                icon="missions"
                tone="brand"
                title="Bientôt disponible"
                description="Ce module sera activé prochainement."
              />
            </div>
            <div className="rounded-md border border-dashed border-line-strong">
              <EmptyState
                icon="alert"
                tone="danger"
                title="Chargement impossible"
                description="Réessayez dans un instant."
                actions={
                  <Button size="sm" variant="secondary">
                    Réessayer
                  </Button>
                }
              />
            </div>
          </div>
        </Demo>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="donnees" title="Données" description="Présenter des chiffres et des listes.">
        <Demo
          title="StatCard"
          use="Indicateur clé avec variation ; le sens de la variation (bon ou mauvais) est explicite."
          wide
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard
              label="Missions en cours"
              value="12"
              trend={{ direction: "up", label: "+3 cette semaine" }}
              icon={<Icon name="missions" />}
            />
            <StatCard
              label="Validations en attente"
              value="4"
              trend={{ direction: "flat", label: "Stable" }}
              icon={<Icon name="approvals" />}
            />
            <StatCard
              label="Coût d’IA du mois"
              value="1 284 €"
              trend={{ direction: "up", label: "+8 % vs mois dernier", sentiment: "negative" }}
              icon={<Icon name="performance" />}
            />
          </div>
        </Demo>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Table"
            description="Défilement horizontal sur mobile, chiffres alignés, état vide."
            actions={<Badge tone="brand">Exemple</Badge>}
          />
          <Table caption="Exemple de tableau de missions">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Mission</TableHeaderCell>
                <TableHeaderCell>Direction</TableHeaderCell>
                <TableHeaderCell>Statut</TableHeaderCell>
                <TableHeaderCell align="right">Avancement</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              <TableRow>
                <TableCell className="font-medium">Exemple — stratégie d’acquisition</TableCell>
                <TableCell className="text-muted">Commercial · Marketing</TableCell>
                <TableCell>
                  <Badge tone="brand" dot>
                    En cours
                  </Badge>
                </TableCell>
                <TableCell align="right">45 %</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Exemple — rapport de trésorerie</TableCell>
                <TableCell className="text-muted">Finance</TableCell>
                <TableCell>
                  <Badge tone="warning" dot>
                    En attente de validation
                  </Badge>
                </TableCell>
                <TableCell align="right">90 %</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <CardFooter>
            <span className="mr-auto text-xs text-subtle">État vide :</span>
          </CardFooter>
          <Table caption="Exemple de tableau vide">
            <TableBody>
              <TableEmpty columns={4}>Aucune mission pour le moment.</TableEmpty>
            </TableBody>
          </Table>
        </Card>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        id="surfaces"
        title="Surfaces et fenêtres"
        description="Regrouper le contenu et superposer une interaction."
      >
        <Demo
          title="Card et PageHeader"
          use="Card : conteneur de base ; PageHeader : titre (h1), description et actions d’une page."
        >
          <Card>
            <CardHeader
              eyebrow="Surtitre"
              title="Titre de carte"
              description="Description de la carte."
              actions={<Badge tone="success">Actif</Badge>}
            />
            <CardBody>
              <p className="text-sm text-muted">Contenu de la carte.</p>
            </CardBody>
            <CardFooter>
              <Button variant="ghost" size="sm">
                Annuler
              </Button>
              <Button size="sm">Enregistrer</Button>
            </CardFooter>
          </Card>
        </Demo>

        <Demo
          title="Modal et Drawer"
          use="Modal : confirmation ou saisie courte. Drawer : panneau latéral (navigation mobile, fiches de détail). Dialog natif : focus piégé, Échap."
        >
          <OverlayDemo />
        </Demo>
      </Section>
    </div>
  );
}
