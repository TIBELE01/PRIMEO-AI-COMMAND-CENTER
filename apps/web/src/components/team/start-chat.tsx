"use client";

import type { OpenCodeAgent, OpenCodeThreadDetail } from "@primeo/shared";
import { Alert, Button, Card, CardBody, EmptyState } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { ChatPanel, type ChatActions } from "./chat-panel";

/**
 * Ouvre la conversation avec un agent qui n'a pas encore de fil : la création n'a lieu
 * qu'à la demande explicite du fondateur (jamais au simple affichage de la page).
 */
export function StartChat({
  agent,
  canManage,
  connectorOnline,
  actions,
}: {
  agent: OpenCodeAgent;
  canManage: boolean;
  connectorOnline: boolean | null;
  actions: ChatActions & {
    start: (agentId: string) => Promise<ActionResult<OpenCodeThreadDetail>>;
  };
}) {
  const [detail, setDetail] = useState<OpenCodeThreadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, startOpening] = useTransition();

  if (detail) {
    return (
      <ChatPanel
        initial={detail}
        agent={agent}
        canManage={canManage}
        connectorOnline={connectorOnline}
        actions={actions}
      />
    );
  }

  if (!canManage) {
    return (
      <EmptyState
        icon="communications"
        title="Aucune conversation ouverte"
        description={`Aucun échange n'a encore eu lieu avec ${agent.displayName}. Seul le fondateur peut ouvrir une conversation directe.`}
      />
    );
  }

  const open = () =>
    startOpening(async () => {
      const result = await actions.start(agent.id);
      if (result.ok) {
        setDetail(result.data);
        setError(null);
      } else {
        setError(result.message);
      }
    });

  return (
    <Card>
      <CardBody className="items-start gap-4">
        {error ? (
          <Alert tone="danger" title="Ouverture impossible">
            {error}
          </Alert>
        ) : null}
        <EmptyState
          icon="communications"
          title={`Ouvrir la conversation avec ${agent.displayName}`}
          description="Le message part dans la file Primeo Link, transmis à OpenCode sur Termux. Les réponses remontent automatiquement."
          className="items-start px-0 py-0 text-left"
          actions={
            <Button loading={opening} onClick={open}>
              Ouvrir la conversation
            </Button>
          }
        />
      </CardBody>
    </Card>
  );
}
