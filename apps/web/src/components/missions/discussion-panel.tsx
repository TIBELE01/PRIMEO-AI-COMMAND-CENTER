"use client";

import {
  groupCommentThreads,
  type MissionAssignee,
  type MissionThreadComment,
  type MissionThreadCommentCreate,
} from "@primeo/shared";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Select,
  Textarea,
  useToast,
} from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate, formatRelativeTime } from "@/utils/relative-time";

export interface DiscussionActions {
  post: (input: MissionThreadCommentCreate) => Promise<ActionResult<{ id: string }>>;
  remove: (commentId: string) => Promise<ActionResult<null>>;
}

function Composer({
  assignees,
  parentId,
  placeholder,
  onPost,
  pending,
  autoFocus = false,
}: {
  assignees: MissionAssignee[];
  parentId: string | null;
  placeholder: string;
  onPost: (input: MissionThreadCommentCreate, reset: () => void) => void;
  pending: boolean;
  autoFocus?: boolean;
}) {
  const [body, setBody] = useState("");
  const [agentId, setAgentId] = useState("");
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        label={placeholder}
        rows={parentId ? 2 : 3}
        value={body}
        maxLength={4000}
        autoFocus={autoFocus}
        onChange={(event) => setBody(event.target.value)}
      />
      <div className="flex flex-wrap items-end gap-3">
        {assignees.length > 0 ? (
          <Select
            label="Publier en tant que"
            value={agentId}
            onChange={(event) => setAgentId(event.target.value)}
          >
            <option value="">Moi (PDG)</option>
            {assignees.map((assignee) => (
              <option key={assignee.agentId} value={assignee.agentId}>
                {assignee.displayName}
              </option>
            ))}
          </Select>
        ) : null}
        <Button
          size="sm"
          loading={pending}
          disabled={!body.trim()}
          onClick={() =>
            onPost({ body, parentId, agentId: agentId || null }, () => {
              setBody("");
            })
          }
        >
          {parentId ? "Répondre" : "Publier"}
        </Button>
      </div>
    </div>
  );
}

function CommentBubble({
  comment,
  timeZone,
  canManage,
  onDelete,
  onReply,
}: {
  comment: MissionThreadComment;
  timeZone?: string | undefined;
  canManage: boolean;
  onDelete: () => void;
  onReply?: (() => void) | undefined;
}) {
  return (
    <div className="flex gap-3">
      <Avatar name={comment.authorName} size="sm" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{comment.authorName}</span>
          {comment.authorType === "agent" ? <Badge tone="brand">Directeur IA</Badge> : null}
          <span className="text-xs text-muted" title={formatFullDate(comment.createdAt, timeZone)}>
            {formatRelativeTime(comment.createdAt)}
          </span>
        </div>
        <p className="whitespace-pre-wrap break-words text-sm">{comment.body}</p>
        {canManage ? (
          <div className="flex gap-3 text-xs">
            {onReply ? (
              <button type="button" className="text-muted underline" onClick={onReply}>
                Répondre
              </button>
            ) : null}
            <button type="button" className="text-danger underline" onClick={onDelete}>
              Supprimer
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Fil de discussion de la mission : le PDG et les directeurs concernés échangent sans quitter la page. */
export function DiscussionPanel({
  comments,
  assignees,
  canManage,
  timeZone,
  actions,
}: {
  comments: MissionThreadComment[];
  assignees: MissionAssignee[];
  canManage: boolean;
  timeZone?: string | undefined;
  actions: DiscussionActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const threads = groupCommentThreads(comments);

  const post = (input: MissionThreadCommentCreate, reset: () => void) => {
    setError(null);
    startTransition(async () => {
      const result = await actions.post(input);
      if (result.ok) {
        reset();
        setReplyTo(null);
        toast({ title: input.parentId ? "Réponse publiée" : "Message publié", tone: "success" });
        router.refresh();
      } else setError(result.message);
    });
  };
  const remove = (id: string) => {
    setError(null);
    startTransition(async () => {
      const result = await actions.remove(id);
      if (result.ok) {
        toast({ title: "Message supprimé", tone: "success" });
        router.refresh();
      } else setError(result.message);
    });
  };

  return (
    <Card>
      <CardHeader
        title="Discussion"
        description="Échangez sur l'avancement de la mission avec les directeurs concernés."
      />
      <CardBody>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {threads.length === 0 ? (
          <p className="text-sm text-muted">Aucun message pour l&apos;instant.</p>
        ) : (
          <ul className="flex flex-col gap-5" aria-label="Fils de discussion">
            {threads.map(({ root, replies }) => (
              <li key={root.id} className="flex flex-col gap-3">
                <CommentBubble
                  comment={root}
                  timeZone={timeZone}
                  canManage={canManage}
                  onDelete={() => remove(root.id)}
                  onReply={() => setReplyTo(replyTo === root.id ? null : root.id)}
                />
                {replies.length > 0 ? (
                  <ul className="ml-4 flex flex-col gap-3 border-l-2 border-line pl-4 sm:ml-8">
                    {replies.map((reply) => (
                      <li key={reply.id}>
                        <CommentBubble
                          comment={reply}
                          timeZone={timeZone}
                          canManage={canManage}
                          onDelete={() => remove(reply.id)}
                        />
                      </li>
                    ))}
                  </ul>
                ) : null}
                {canManage && replyTo === root.id ? (
                  <div className="ml-4 border-l-2 border-line pl-4 sm:ml-8">
                    <Composer
                      assignees={assignees}
                      parentId={root.id}
                      placeholder="Votre réponse"
                      onPost={post}
                      pending={pending}
                      autoFocus
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canManage ? (
          <Composer
            assignees={assignees}
            parentId={null}
            placeholder="Nouveau message"
            onPost={post}
            pending={pending}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}
