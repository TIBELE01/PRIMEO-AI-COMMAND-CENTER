"use client";

import {
  Avatar,
  Button,
  Drawer,
  DropdownMenu,
  Icon,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Modal,
  Pagination,
  Tabs,
  useToast,
} from "@primeo/ui";
import { useState } from "react";

/** Démonstrations interactives du design system (composants à état). */

export function TabsDemo() {
  return (
    <Tabs
      label="Exemple d'onglets"
      defaultValue="progress"
      items={[
        {
          id: "progress",
          label: "En cours",
          count: 4,
          content: <p className="text-sm text-muted">Les missions en cours s’afficheraient ici.</p>,
        },
        {
          id: "approval",
          label: "À valider",
          count: 2,
          content: <p className="text-sm text-muted">Les décisions en attente de validation.</p>,
        },
        {
          id: "done",
          label: "Terminées",
          content: <p className="text-sm text-muted">L’historique des missions terminées.</p>,
        },
        { id: "archive", label: "Archives", disabled: true, content: null },
      ]}
    />
  );
}

export function MenuDemo() {
  const { toast } = useToast();
  return (
    <DropdownMenu
      label="Actions de l'exemple"
      align="start"
      trigger={(props) => (
        <button
          {...props}
          className="inline-flex h-11 items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-semibold text-ink shadow-xs transition hover:bg-surface-muted"
        >
          Actions
          <Icon name="chevron-down" className="h-4 w-4 text-subtle" />
        </button>
      )}
    >
      <MenuLabel>
        <div className="flex items-center gap-2.5">
          <Avatar name="Directeur Marketing" size="sm" />
          <p className="text-sm font-semibold text-ink">Directeur Marketing</p>
        </div>
      </MenuLabel>
      <MenuSeparator />
      <MenuItem onClick={() => toast({ title: "Mission créée", tone: "success" })}>
        <Icon name="plus" className="h-4 w-4 text-subtle" />
        Nouvelle mission
      </MenuItem>
      <MenuItem onClick={() => toast({ title: "Agent mis en pause", tone: "warning" })}>
        <Icon name="activity" className="h-4 w-4 text-subtle" />
        Mettre en pause
      </MenuItem>
    </DropdownMenu>
  );
}

export function PaginationDemo() {
  const [page, setPage] = useState(4);
  return (
    <Pagination page={page} pageCount={12} onPageChange={setPage} label="Pagination de l'exemple" />
  );
}

export function ToastDemo() {
  const { toast } = useToast();
  return (
    <div className="flex flex-wrap gap-3">
      <Button
        variant="secondary"
        onClick={() =>
          toast({
            title: "Rapport publié",
            description: "Le rapport hebdomadaire est disponible.",
            tone: "success",
          })
        }
      >
        Succès
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast({
            title: "Validation requise",
            description: "Une décision attend votre accord.",
            tone: "warning",
          })
        }
      >
        Avertissement
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast({
            title: "Échec de l'envoi",
            description: "Réessayez dans un instant.",
            tone: "danger",
            duration: 0,
          })
        }
      >
        Erreur (reste affichée)
      </Button>
    </div>
  );
}

export function OverlayDemo() {
  const [modal, setModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  return (
    <div className="flex flex-wrap gap-3">
      <Button variant="secondary" onClick={() => setModal(true)}>
        Ouvrir la modale
      </Button>
      <Button variant="secondary" onClick={() => setDrawer(true)}>
        Ouvrir le panneau latéral
      </Button>
      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Approuver la décision ?"
        description="Exemple de confirmation d'une action de niveau 2."
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(false)}>
              Annuler
            </Button>
            <Button onClick={() => setModal(false)}>Approuver</Button>
          </>
        }
      >
        La modale se ferme avec Échap, par un clic à l’extérieur ou avec le bouton de fermeture ; le
        focus reste piégé à l’intérieur tant qu’elle est ouverte.
      </Modal>
      <Drawer open={drawer} onClose={() => setDrawer(false)} title="Panneau latéral" side="right">
        <div className="flex flex-col gap-3 p-5 text-sm text-muted">
          <p className="text-base font-semibold text-ink">Panneau latéral</p>
          <p>
            Utilisé pour la navigation mobile, et prévu pour les fiches de détail (mission, agent,
            validation).
          </p>
        </div>
      </Drawer>
    </div>
  );
}
