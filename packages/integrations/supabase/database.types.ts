export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      activity_logs: {
        Row: {
          action: string
          actor_agent_id: string | null
          actor_type: Database["public"]["Enums"]["actor_type"]
          actor_user_id: string | null
          approval_request_id: string | null
          authorization_level: number | null
          capability_id: string | null
          details: NonNullable<Json>
          entity_id: string | null
          entity_type: string | null
          id: number
          ip_address: unknown
          mission_id: string | null
          occurred_at: string
          outcome: Database["public"]["Enums"]["activity_outcome"]
          previous_hash: string | null
          request_id: string | null
          row_hash: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_agent_id?: string | null
          actor_type: Database["public"]["Enums"]["actor_type"]
          actor_user_id?: string | null
          approval_request_id?: string | null
          authorization_level?: number | null
          capability_id?: string | null
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type?: string | null
          id?: never
          ip_address?: unknown
          mission_id?: string | null
          occurred_at?: string
          outcome: Database["public"]["Enums"]["activity_outcome"]
          previous_hash?: string | null
          request_id?: string | null
          row_hash: string
        }
        Update: {
          action?: string
          actor_agent_id?: string | null
          actor_type?: Database["public"]["Enums"]["actor_type"]
          actor_user_id?: string | null
          approval_request_id?: string | null
          authorization_level?: number | null
          capability_id?: string | null
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type?: string | null
          id?: never
          ip_address?: unknown
          mission_id?: string | null
          occurred_at?: string
          outcome?: Database["public"]["Enums"]["activity_outcome"]
          previous_hash?: string | null
          request_id?: string | null
          row_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_actor_agent_id_fkey"
            columns: ["actor_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_approval_request_id_fkey"
            columns: ["approval_request_id"]
            isOneToOne: false
            referencedRelation: "approval_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_capability_id_fkey"
            columns: ["capability_id"]
            isOneToOne: false
            referencedRelation: "capabilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_memories: {
        Row: {
          agent_id: string
          content: string
          covers_from: string | null
          covers_to: string | null
          created_at: string
          embedding: string | null
          expires_at: string | null
          id: string
          importance: number
          kind: Database["public"]["Enums"]["memory_kind"]
          metadata: NonNullable<Json>
          mission_id: string | null
          scope: Database["public"]["Enums"]["memory_scope"]
          source: string | null
          source_count: number | null
          summarized_into: string | null
          updated_at: string
          visibility: Database["public"]["Enums"]["memory_visibility"]
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          content: string
          covers_from?: string | null
          covers_to?: string | null
          created_at?: string
          embedding?: string | null
          expires_at?: string | null
          id?: string
          importance?: number
          kind?: Database["public"]["Enums"]["memory_kind"]
          metadata?: NonNullable<Json>
          mission_id?: string | null
          scope: Database["public"]["Enums"]["memory_scope"]
          source?: string | null
          source_count?: number | null
          summarized_into?: string | null
          updated_at?: string
          visibility?: Database["public"]["Enums"]["memory_visibility"]
        }
        Update: {
          agent_id?: string
          content?: string
          covers_from?: string | null
          covers_to?: string | null
          created_at?: string
          embedding?: string | null
          expires_at?: string | null
          id?: string
          importance?: number
          kind?: Database["public"]["Enums"]["memory_kind"]
          metadata?: NonNullable<Json>
          mission_id?: string | null
          scope?: Database["public"]["Enums"]["memory_scope"]
          source?: string | null
          source_count?: number | null
          summarized_into?: string | null
          updated_at?: string
          visibility?: Database["public"]["Enums"]["memory_visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "agent_memories_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_memories_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_memories_summarized_into_fkey"
            columns: ["summarized_into"]
            isOneToOne: false
            referencedRelation: "agent_memories"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_permissions: {
        Row: {
          agent_id: string
          authorization_level: number
          capability_id: string
          constraints: NonNullable<Json>
          created_at: string
          expires_at: string | null
          granted_at: string
          granted_by_user_id: string
          id: string
          revoked_at: string | null
          revoked_by_user_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          authorization_level: number
          capability_id: string
          constraints?: NonNullable<Json>
          created_at?: string
          expires_at?: string | null
          granted_at?: string
          granted_by_user_id: string
          id?: string
          revoked_at?: string | null
          revoked_by_user_id?: string | null
          updated_at?: string
        }
        Update: {
          agent_id?: string
          authorization_level?: number
          capability_id?: string
          constraints?: NonNullable<Json>
          created_at?: string
          expires_at?: string | null
          granted_at?: string
          granted_by_user_id?: string
          id?: string
          revoked_at?: string | null
          revoked_by_user_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_permissions_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_permissions_capability_id_fkey"
            columns: ["capability_id"]
            isOneToOne: false
            referencedRelation: "capabilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_permissions_granted_by_user_id_fkey"
            columns: ["granted_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_permissions_revoked_by_user_id_fkey"
            columns: ["revoked_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_templates: {
        Row: {
          content: string
          created_at: string
          created_by_user_id: string
          description: string | null
          id: string
          kind: Database["public"]["Enums"]["agent_template_kind"]
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          created_by_user_id: string
          description?: string | null
          id?: string
          kind: Database["public"]["Enums"]["agent_template_kind"]
          name: string
          updated_at?: string
        }
        Update: {
          content?: string
          created_at?: string
          created_by_user_id?: string
          description?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["agent_template_kind"]
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_templates_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      agents: {
        Row: {
          autonomy_level: number
          avatar_url: string | null
          behavior: NonNullable<Json>
          config_version: number
          created_at: string
          department_id: string
          display_name: string
          id: string
          kind: Database["public"]["Enums"]["agent_kind"]
          max_delegation_depth: number
          model_name: string
          model_provider: Database["public"]["Enums"]["ai_model_provider"]
          model_settings: NonNullable<Json>
          monthly_budget_usd: number | null
          personality: string | null
          responsibilities: string[]
          slug: string
          status: Database["public"]["Enums"]["agent_status"]
          supervisor_agent_id: string | null
          system_instructions: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          autonomy_level?: number
          avatar_url?: string | null
          behavior?: NonNullable<Json>
          config_version?: number
          created_at?: string
          department_id: string
          display_name: string
          id?: string
          kind: Database["public"]["Enums"]["agent_kind"]
          max_delegation_depth?: number
          model_name: string
          model_provider: Database["public"]["Enums"]["ai_model_provider"]
          model_settings?: NonNullable<Json>
          monthly_budget_usd?: number | null
          personality?: string | null
          responsibilities?: string[]
          slug: string
          status?: Database["public"]["Enums"]["agent_status"]
          supervisor_agent_id?: string | null
          system_instructions: string
          title: string
          updated_at?: string
        }
        Update: {
          autonomy_level?: number
          avatar_url?: string | null
          behavior?: NonNullable<Json>
          config_version?: number
          created_at?: string
          department_id?: string
          display_name?: string
          id?: string
          kind?: Database["public"]["Enums"]["agent_kind"]
          max_delegation_depth?: number
          model_name?: string
          model_provider?: Database["public"]["Enums"]["ai_model_provider"]
          model_settings?: NonNullable<Json>
          monthly_budget_usd?: number | null
          personality?: string | null
          responsibilities?: string[]
          slug?: string
          status?: Database["public"]["Enums"]["agent_status"]
          supervisor_agent_id?: string | null
          system_instructions?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agents_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agents_supervisor_agent_id_fkey"
            columns: ["supervisor_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_usage: {
        Row: {
          agent_id: string | null
          cost_usd: number
          created_at: string
          error_code: string | null
          id: number
          input_tokens: number
          latency_ms: number | null
          mission_id: string | null
          model: string
          operation: string
          output_tokens: number
          provider: Database["public"]["Enums"]["integration_provider"]
          succeeded: boolean
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          cost_usd?: number
          created_at?: string
          error_code?: string | null
          id?: never
          input_tokens?: number
          latency_ms?: number | null
          mission_id?: string | null
          model: string
          operation?: string
          output_tokens?: number
          provider: Database["public"]["Enums"]["integration_provider"]
          succeeded: boolean
        }
        Update: {
          agent_id?: string | null
          cost_usd?: number
          created_at?: string
          error_code?: string | null
          id?: never
          input_tokens?: number
          latency_ms?: number | null
          mission_id?: string | null
          model?: string
          operation?: string
          output_tokens?: number
          provider?: Database["public"]["Enums"]["integration_provider"]
          succeeded?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
        ]
      }
      app_settings: {
        Row: {
          category: string
          constraints: NonNullable<Json>
          default_value: NonNullable<Json>
          description: string
          key: string
          label: string
          updated_at: string
          updated_by: string | null
          value: NonNullable<Json>
          value_type: string
        }
        ComputedFields: never
        Insert: {
          category: string
          constraints?: NonNullable<Json>
          default_value: NonNullable<Json>
          description: string
          key: string
          label: string
          updated_at?: string
          updated_by?: string | null
          value: NonNullable<Json>
          value_type: string
        }
        Update: {
          category?: string
          constraints?: NonNullable<Json>
          default_value?: NonNullable<Json>
          description?: string
          key?: string
          label?: string
          updated_at?: string
          updated_by?: string | null
          value?: NonNullable<Json>
          value_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      approval_requests: {
        Row: {
          authorization_level: number
          capability_id: string | null
          created_at: string
          decided_at: string | null
          decided_by_user_id: string | null
          decision_comment: string | null
          executed_at: string | null
          expires_at: string | null
          id: string
          mission_id: string | null
          previous_request_id: string | null
          proposed_action: NonNullable<Json>
          proposed_action_hash: string
          rationale: string | null
          reference: string
          requested_by_agent_id: string
          status: Database["public"]["Enums"]["approval_status"]
          summary: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          authorization_level: number
          capability_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by_user_id?: string | null
          decision_comment?: string | null
          executed_at?: string | null
          expires_at?: string | null
          id?: string
          mission_id?: string | null
          previous_request_id?: string | null
          proposed_action: NonNullable<Json>
          proposed_action_hash: string
          rationale?: string | null
          reference?: string
          requested_by_agent_id: string
          status?: Database["public"]["Enums"]["approval_status"]
          summary: string
          title: string
          updated_at?: string
        }
        Update: {
          authorization_level?: number
          capability_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by_user_id?: string | null
          decision_comment?: string | null
          executed_at?: string | null
          expires_at?: string | null
          id?: string
          mission_id?: string | null
          previous_request_id?: string | null
          proposed_action?: NonNullable<Json>
          proposed_action_hash?: string
          rationale?: string | null
          reference?: string
          requested_by_agent_id?: string
          status?: Database["public"]["Enums"]["approval_status"]
          summary?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "approval_requests_capability_id_fkey"
            columns: ["capability_id"]
            isOneToOne: false
            referencedRelation: "capabilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_decided_by_user_id_fkey"
            columns: ["decided_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_previous_request_id_fkey"
            columns: ["previous_request_id"]
            isOneToOne: false
            referencedRelation: "approval_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_requested_by_agent_id_fkey"
            columns: ["requested_by_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      capabilities: {
        Row: {
          category: string
          created_at: string
          default_authorization_level: number
          description: string
          id: string
          input_schema: NonNullable<Json>
          integration_id: string | null
          is_enabled: boolean
          name: string
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          default_authorization_level: number
          description: string
          id?: string
          input_schema?: NonNullable<Json>
          integration_id?: string | null
          is_enabled?: boolean
          name: string
          slug: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          default_authorization_level?: number
          description?: string
          id?: string
          input_schema?: NonNullable<Json>
          integration_id?: string | null
          is_enabled?: boolean
          name?: string
          slug?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "capabilities_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_folders: {
        Row: {
          color: string
          created_at: string
          id: string
          name: string
          owner_user_id: string
          position: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          color?: string
          created_at?: string
          id?: string
          name: string
          owner_user_id?: string
          position?: number
          updated_at?: string
        }
        Update: {
          color?: string
          created_at?: string
          id?: string
          name?: string
          owner_user_id?: string
          position?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_folders_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_participants: {
        Row: {
          agent_id: string | null
          conversation_id: string
          id: string
          joined_at: string
          left_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          conversation_id: string
          id?: string
          joined_at?: string
          left_at?: string | null
          user_id?: string | null
        }
        Update: {
          agent_id?: string | null
          conversation_id?: string
          id?: string
          joined_at?: string
          left_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversation_participants_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_participants_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          archived_at: string | null
          created_at: string
          created_by_agent_id: string | null
          created_by_user_id: string | null
          folder_id: string | null
          id: string
          kind: Database["public"]["Enums"]["conversation_kind"]
          last_message_at: string | null
          mission_id: string | null
          pinned_at: string | null
          status: Database["public"]["Enums"]["conversation_status"]
          title: string | null
          title_source: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          created_by_agent_id?: string | null
          created_by_user_id?: string | null
          folder_id?: string | null
          id?: string
          kind: Database["public"]["Enums"]["conversation_kind"]
          last_message_at?: string | null
          mission_id?: string | null
          pinned_at?: string | null
          status?: Database["public"]["Enums"]["conversation_status"]
          title?: string | null
          title_source?: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          created_by_agent_id?: string | null
          created_by_user_id?: string | null
          folder_id?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["conversation_kind"]
          last_message_at?: string | null
          mission_id?: string | null
          pinned_at?: string | null
          status?: Database["public"]["Enums"]["conversation_status"]
          title?: string | null
          title_source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_created_by_agent_id_fkey"
            columns: ["created_by_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "conversation_folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
        ]
      }
      departments: {
        Row: {
          created_at: string
          description: string | null
          display_order: number
          id: string
          is_active: boolean
          name: string
          parent_id: string | null
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          name: string
          parent_id?: string | null
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          name?: string
          parent_id?: string | null
          slug?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      error_events: {
        Row: {
          code: string | null
          context: NonNullable<Json>
          fingerprint: string
          id: number
          message: string
          name: string
          occurred_at: string
          occurrences: number
          request_id: string | null
          route: string | null
          severity: string
          source: string
          stack: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          code?: string | null
          context?: NonNullable<Json>
          fingerprint: string
          id?: never
          message: string
          name: string
          occurred_at?: string
          occurrences?: number
          request_id?: string | null
          route?: string | null
          severity: string
          source: string
          stack?: string | null
          user_id?: string | null
        }
        Update: {
          code?: string | null
          context?: NonNullable<Json>
          fingerprint?: string
          id?: never
          message?: string
          name?: string
          occurred_at?: string
          occurrences?: number
          request_id?: string | null
          route?: string | null
          severity?: string
          source?: string
          stack?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "error_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      file_links: {
        Row: {
          created_at: string
          created_by: string | null
          entity_id: string
          entity_type: string
          file_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          entity_id: string
          entity_type: string
          file_id: string
          id?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          entity_id?: string
          entity_type?: string
          file_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "file_links_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "file_links_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "files"
            referencedColumns: ["id"]
          },
        ]
      }
      files: {
        Row: {
          category: Database["public"]["Enums"]["file_category"]
          created_at: string
          description: string | null
          id: string
          mime_type: string
          original_name: string
          sha256: string
          size_bytes: number
          storage_path: string
          updated_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          category?: Database["public"]["Enums"]["file_category"]
          created_at?: string
          description?: string | null
          id?: string
          mime_type: string
          original_name: string
          sha256: string
          size_bytes: number
          storage_path: string
          updated_at?: string
          uploaded_by?: string | null
        }
        Update: {
          category?: Database["public"]["Enums"]["file_category"]
          created_at?: string
          description?: string | null
          id?: string
          mime_type?: string
          original_name?: string
          sha256?: string
          size_bytes?: number
          storage_path?: string
          updated_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "files_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_secrets: {
        Row: {
          auth_tag: string
          ciphertext: string
          created_at: string
          expires_at: string | null
          fingerprint: string
          id: string
          integration_id: string
          iv: string
          key_version: number
          name: string
          rotated_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auth_tag: string
          ciphertext: string
          created_at?: string
          expires_at?: string | null
          fingerprint: string
          id?: string
          integration_id: string
          iv: string
          key_version?: number
          name: string
          rotated_at?: string | null
          updated_at?: string
        }
        Update: {
          auth_tag?: string
          ciphertext?: string
          created_at?: string
          expires_at?: string | null
          fingerprint?: string
          id?: string
          integration_id?: string
          iv?: string
          key_version?: number
          name?: string
          rotated_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_secrets_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      integrations: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          id: string
          last_error: string | null
          last_health_check_at: string | null
          name: string
          provider: Database["public"]["Enums"]["integration_provider"]
          slug: string
          status: Database["public"]["Enums"]["integration_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          created_at?: string
          id?: string
          last_error?: string | null
          last_health_check_at?: string | null
          name: string
          provider: Database["public"]["Enums"]["integration_provider"]
          slug: string
          status?: Database["public"]["Enums"]["integration_status"]
          updated_at?: string
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          id?: string
          last_error?: string | null
          last_health_check_at?: string | null
          name?: string
          provider?: Database["public"]["Enums"]["integration_provider"]
          slug?: string
          status?: Database["public"]["Enums"]["integration_status"]
          updated_at?: string
        }
        Relationships: []
      }
      engine_heartbeats: {
        Row: {
          beat_at: string
          info: NonNullable<Json>
          worker: string
        }
        ComputedFields: never
        Insert: {
          beat_at?: string
          info?: NonNullable<Json>
          worker: string
        }
        Update: {
          beat_at?: string
          info?: NonNullable<Json>
          worker?: string
        }
        Relationships: []
      }
      jobs: {
        Row: {
          agent_id: string | null
          attempts: number
          created_at: string
          created_by_user_id: string | null
          error: string | null
          finished_at: string | null
          heartbeat_at: string | null
          id: string
          idempotency_key: string | null
          kind: string
          locked_by: string | null
          max_attempts: number
          mission_id: string | null
          payload: NonNullable<Json>
          priority: number
          result: Json | null
          run_at: string
          scheduled_task_id: string | null
          started_at: string | null
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          attempts?: number
          created_at?: string
          created_by_user_id?: string | null
          error?: string | null
          finished_at?: string | null
          heartbeat_at?: string | null
          id?: string
          idempotency_key?: string | null
          kind: string
          locked_by?: string | null
          max_attempts: number
          mission_id?: string | null
          payload?: NonNullable<Json>
          priority?: number
          result?: Json | null
          run_at?: string
          scheduled_task_id?: string | null
          started_at?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          agent_id?: string | null
          attempts?: number
          created_at?: string
          created_by_user_id?: string | null
          error?: string | null
          finished_at?: string | null
          heartbeat_at?: string | null
          id?: string
          idempotency_key?: string | null
          kind?: string
          locked_by?: string | null
          max_attempts?: number
          mission_id?: string | null
          payload?: NonNullable<Json>
          priority?: number
          result?: Json | null
          run_at?: string
          scheduled_task_id?: string | null
          started_at?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      job_logs: {
        Row: {
          at: string
          data: NonNullable<Json>
          id: number
          job_id: string
          level: string
          message: string
          step: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          data?: NonNullable<Json>
          id?: number
          job_id: string
          level?: string
          message: string
          step?: string
        }
        Update: {
          at?: string
          data?: NonNullable<Json>
          id?: number
          job_id?: string
          level?: string
          message?: string
          step?: string
        }
        Relationships: []
      }
      job_policies: {
        Row: {
          backoff_factor: number
          backoff_seconds: number
          description: string | null
          heartbeat_timeout_seconds: number
          is_enabled: boolean
          kind: string
          max_attempts: number
          max_backoff_seconds: number
          notify_on_failure: boolean
          retry_enabled: boolean
          timeout_seconds: number
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          backoff_factor?: number
          backoff_seconds?: number
          description?: string | null
          heartbeat_timeout_seconds?: number
          is_enabled?: boolean
          kind: string
          max_attempts?: number
          max_backoff_seconds?: number
          notify_on_failure?: boolean
          retry_enabled?: boolean
          timeout_seconds?: number
          title: string
          updated_at?: string
        }
        Update: {
          backoff_factor?: number
          backoff_seconds?: number
          description?: string | null
          heartbeat_timeout_seconds?: number
          is_enabled?: boolean
          kind?: string
          max_attempts?: number
          max_backoff_seconds?: number
          notify_on_failure?: boolean
          retry_enabled?: boolean
          timeout_seconds?: number
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      scheduled_tasks: {
        Row: {
          consecutive_failures: number
          created_at: string
          created_by_user_id: string | null
          frequency: string
          id: string
          interval_minutes: number | null
          is_enabled: boolean
          kind: string
          last_job_id: string | null
          last_run_at: string | null
          last_status: string | null
          month_day: number | null
          name: string
          next_run_at: string | null
          payload: NonNullable<Json>
          run_time: string
          timezone: string
          updated_at: string
          weekday: number | null
        }
        ComputedFields: never
        Insert: {
          consecutive_failures?: number
          created_at?: string
          created_by_user_id?: string | null
          frequency: string
          id?: string
          interval_minutes?: number | null
          is_enabled?: boolean
          kind: string
          last_job_id?: string | null
          last_run_at?: string | null
          last_status?: string | null
          month_day?: number | null
          name: string
          next_run_at?: string | null
          payload?: NonNullable<Json>
          run_time?: string
          timezone?: string
          updated_at?: string
          weekday?: number | null
        }
        Update: {
          consecutive_failures?: number
          created_at?: string
          created_by_user_id?: string | null
          frequency?: string
          id?: string
          interval_minutes?: number | null
          is_enabled?: boolean
          kind?: string
          last_job_id?: string | null
          last_run_at?: string | null
          last_status?: string | null
          month_day?: number | null
          name?: string
          next_run_at?: string | null
          payload?: NonNullable<Json>
          run_time?: string
          timezone?: string
          updated_at?: string
          weekday?: number | null
        }
        Relationships: []
      }
      kpi_measurements: {
        Row: {
          created_at: string
          id: number
          kpi_id: string
          measured_at: string
          metadata: NonNullable<Json>
          recorded_by_agent_id: string | null
          source: Database["public"]["Enums"]["measurement_source"]
          value: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          kpi_id: string
          measured_at: string
          metadata?: NonNullable<Json>
          recorded_by_agent_id?: string | null
          source: Database["public"]["Enums"]["measurement_source"]
          value: number
        }
        Update: {
          created_at?: string
          id?: never
          kpi_id?: string
          measured_at?: string
          metadata?: NonNullable<Json>
          recorded_by_agent_id?: string | null
          source?: Database["public"]["Enums"]["measurement_source"]
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "kpi_measurements_kpi_id_fkey"
            columns: ["kpi_id"]
            isOneToOne: false
            referencedRelation: "kpis"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kpi_measurements_recorded_by_agent_id_fkey"
            columns: ["recorded_by_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      kpis: {
        Row: {
          agent_id: string | null
          created_at: string
          department_id: string | null
          description: string | null
          direction: Database["public"]["Enums"]["kpi_direction"]
          id: string
          is_active: boolean
          name: string
          objective_id: string | null
          slug: string
          target_value: number | null
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          created_at?: string
          department_id?: string | null
          description?: string | null
          direction: Database["public"]["Enums"]["kpi_direction"]
          id?: string
          is_active?: boolean
          name: string
          objective_id?: string | null
          slug: string
          target_value?: number | null
          unit: string
          updated_at?: string
        }
        Update: {
          agent_id?: string | null
          created_at?: string
          department_id?: string | null
          description?: string | null
          direction?: Database["public"]["Enums"]["kpi_direction"]
          id?: string
          is_active?: boolean
          name?: string
          objective_id?: string | null
          slug?: string
          target_value?: number | null
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kpis_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kpis_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kpis_objective_id_fkey"
            columns: ["objective_id"]
            isOneToOne: false
            referencedRelation: "objectives"
            referencedColumns: ["id"]
          },
        ]
      }
      message_templates: {
        Row: {
          body: string
          category: string
          created_at: string
          id: string
          owner_user_id: string
          shortcut: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body: string
          category?: string
          created_at?: string
          id?: string
          owner_user_id?: string
          shortcut?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          body?: string
          category?: string
          created_at?: string
          id?: string
          owner_user_id?: string
          shortcut?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_templates_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          attachments: NonNullable<Json>
          content: string
          content_format: Database["public"]["Enums"]["content_format"]
          conversation_id: string
          created_at: string
          edited_at: string | null
          id: string
          metadata: NonNullable<Json>
          reply_to_message_id: string | null
          search_tsv: unknown
          sender_agent_id: string | null
          sender_type: Database["public"]["Enums"]["actor_type"]
          sender_user_id: string | null
          superseded_at: string | null
        }
        ComputedFields: never
        Insert: {
          attachments?: NonNullable<Json>
          content: string
          content_format?: Database["public"]["Enums"]["content_format"]
          conversation_id: string
          created_at?: string
          edited_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          reply_to_message_id?: string | null
          search_tsv?: never
          sender_agent_id?: string | null
          sender_type: Database["public"]["Enums"]["actor_type"]
          sender_user_id?: string | null
          superseded_at?: string | null
        }
        Update: {
          attachments?: NonNullable<Json>
          content?: string
          content_format?: Database["public"]["Enums"]["content_format"]
          conversation_id?: string
          created_at?: string
          edited_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          reply_to_message_id?: string | null
          search_tsv?: never
          sender_agent_id?: string | null
          sender_type?: Database["public"]["Enums"]["actor_type"]
          sender_user_id?: string | null
          superseded_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_reply_to_message_id_fkey"
            columns: ["reply_to_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_agent_id_fkey"
            columns: ["sender_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_user_id_fkey"
            columns: ["sender_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      mission_assignments: {
        Row: {
          agent_id: string
          assigned_at: string
          mission_id: string
          role: Database["public"]["Enums"]["mission_role"]
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          assigned_at?: string
          mission_id: string
          role?: Database["public"]["Enums"]["mission_role"]
        }
        Update: {
          agent_id?: string
          assigned_at?: string
          mission_id?: string
          role?: Database["public"]["Enums"]["mission_role"]
        }
        Relationships: [
          {
            foreignKeyName: "mission_assignments_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mission_assignments_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
        ]
      }
      mission_events: {
        Row: {
          actor_agent_id: string | null
          actor_type: Database["public"]["Enums"]["actor_type"]
          actor_user_id: string | null
          created_at: string
          event_type: string
          from_status: Database["public"]["Enums"]["mission_status"] | null
          id: number
          mission_id: string
          note: string | null
          progress: number | null
          to_status: Database["public"]["Enums"]["mission_status"] | null
        }
        ComputedFields: never
        Insert: {
          actor_agent_id?: string | null
          actor_type: Database["public"]["Enums"]["actor_type"]
          actor_user_id?: string | null
          created_at?: string
          event_type: string
          from_status?: Database["public"]["Enums"]["mission_status"] | null
          id?: never
          mission_id: string
          note?: string | null
          progress?: number | null
          to_status?: Database["public"]["Enums"]["mission_status"] | null
        }
        Update: {
          actor_agent_id?: string | null
          actor_type?: Database["public"]["Enums"]["actor_type"]
          actor_user_id?: string | null
          created_at?: string
          event_type?: string
          from_status?: Database["public"]["Enums"]["mission_status"] | null
          id?: never
          mission_id?: string
          note?: string | null
          progress?: number | null
          to_status?: Database["public"]["Enums"]["mission_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "mission_events_actor_agent_id_fkey"
            columns: ["actor_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mission_events_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mission_events_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
        ]
      }
      mission_comments: {
        Row: {
          author_agent_id: string | null
          author_type: string
          author_user_id: string | null
          body: string
          created_at: string
          id: string
          mission_id: string
          parent_id: string | null
        }
        ComputedFields: never
        Insert: {
          author_agent_id?: string | null
          author_type: string
          author_user_id?: string | null
          body: string
          created_at?: string
          id?: string
          mission_id: string
          parent_id?: string | null
        }
        Update: {
          author_agent_id?: string | null
          author_type?: string
          author_user_id?: string | null
          body?: string
          created_at?: string
          id?: string
          mission_id?: string
          parent_id?: string | null
        }
        Relationships: []
      }
      mission_deliverables: {
        Row: {
          author_agent_id: string | null
          content: string
          created_at: string
          id: string
          kind: string
          mission_id: string
          review_note: string | null
          reviewed_at: string | null
          reviewed_by_user_id: string | null
          status: string
          submitted_by_user_id: string | null
          title: string
          version: number
        }
        ComputedFields: never
        Insert: {
          author_agent_id?: string | null
          content: string
          created_at?: string
          id?: string
          kind: string
          mission_id: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by_user_id?: string | null
          status?: string
          submitted_by_user_id?: string | null
          title: string
          version: number
        }
        Update: {
          author_agent_id?: string | null
          content?: string
          created_at?: string
          id?: string
          kind?: string
          mission_id?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by_user_id?: string | null
          status?: string
          submitted_by_user_id?: string | null
          title?: string
          version?: number
        }
        Relationships: []
      }
      mission_schedules: {
        Row: {
          agent_id: string | null
          created_at: string
          created_by_user_id: string | null
          cron_expression: string
          frequency: string | null
          id: string
          is_enabled: boolean
          last_run_at: string | null
          mission_template: Json | null
          month_day: number | null
          name: string
          next_run_at: string | null
          occurrences: number
          run_time: string
          template_id: string | null
          timezone: string
          updated_at: string
          weekday: number | null
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          created_at?: string
          created_by_user_id?: string | null
          cron_expression: string
          frequency?: string | null
          id?: string
          is_enabled?: boolean
          last_run_at?: string | null
          mission_template?: Json | null
          month_day?: number | null
          name: string
          next_run_at?: string | null
          occurrences?: number
          run_time?: string
          template_id?: string | null
          timezone?: string
          updated_at?: string
          weekday?: number | null
        }
        Update: {
          agent_id?: string | null
          created_at?: string
          created_by_user_id?: string | null
          cron_expression?: string
          frequency?: string | null
          id?: string
          is_enabled?: boolean
          last_run_at?: string | null
          mission_template?: Json | null
          month_day?: number | null
          name?: string
          next_run_at?: string | null
          occurrences?: number
          run_time?: string
          template_id?: string | null
          timezone?: string
          updated_at?: string
          weekday?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "mission_schedules_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mission_schedules_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      mission_templates: {
        Row: {
          assignments: Json
          created_at: string
          created_by_user_id: string | null
          deliverable: string | null
          department_id: string | null
          description: string | null
          due_offset_days: number | null
          id: string
          mission_description: string | null
          name: string
          objective: string | null
          priority: Database["public"]["Enums"]["mission_priority"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignments?: Json
          created_at?: string
          created_by_user_id?: string | null
          deliverable?: string | null
          department_id?: string | null
          description?: string | null
          due_offset_days?: number | null
          id?: string
          mission_description?: string | null
          name: string
          objective?: string | null
          priority?: Database["public"]["Enums"]["mission_priority"]
          title: string
          updated_at?: string
        }
        Update: {
          assignments?: Json
          created_at?: string
          created_by_user_id?: string | null
          deliverable?: string | null
          department_id?: string | null
          description?: string | null
          due_offset_days?: number | null
          id?: string
          mission_description?: string | null
          name?: string
          objective?: string | null
          priority?: Database["public"]["Enums"]["mission_priority"]
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      missions: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by_agent_id: string | null
          created_by_user_id: string | null
          deliverable: string | null
          description: string | null
          due_at: string | null
          id: string
          metadata: NonNullable<Json>
          objective: string | null
          level: number | null
          parent_mission_id: string | null
          priority: Database["public"]["Enums"]["mission_priority"]
          progress: number
          reference: string
          result: Json | null
          result_summary: string | null
          started_at: string | null
          status: Database["public"]["Enums"]["mission_status"]
          submitted_at: string | null
          title: string
          updated_at: string
          validated_at: string | null
          validated_by_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by_agent_id?: string | null
          created_by_user_id?: string | null
          deliverable?: string | null
          description?: string | null
          due_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          objective?: string | null
          level?: number | null
          parent_mission_id?: string | null
          priority?: Database["public"]["Enums"]["mission_priority"]
          progress?: number
          reference?: string
          result?: Json | null
          result_summary?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["mission_status"]
          submitted_at?: string | null
          title: string
          updated_at?: string
          validated_at?: string | null
          validated_by_user_id?: string | null
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by_agent_id?: string | null
          created_by_user_id?: string | null
          deliverable?: string | null
          description?: string | null
          due_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          objective?: string | null
          level?: number | null
          parent_mission_id?: string | null
          priority?: Database["public"]["Enums"]["mission_priority"]
          progress?: number
          reference?: string
          result?: Json | null
          result_summary?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["mission_status"]
          submitted_at?: string | null
          title?: string
          updated_at?: string
          validated_at?: string | null
          validated_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "missions_created_by_agent_id_fkey"
            columns: ["created_by_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "missions_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "missions_parent_mission_id_fkey"
            columns: ["parent_mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "missions_validated_by_user_id_fkey"
            columns: ["validated_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          dedupe_key: string | null
          entity_id: string | null
          entity_type: string | null
          id: string
          link_path: string | null
          read_at: string | null
          severity: Database["public"]["Enums"]["severity"]
          title: string
          type: Database["public"]["Enums"]["notification_type"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          dedupe_key?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          link_path?: string | null
          read_at?: string | null
          severity?: Database["public"]["Enums"]["severity"]
          title: string
          type: Database["public"]["Enums"]["notification_type"]
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          dedupe_key?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          link_path?: string | null
          read_at?: string | null
          severity?: Database["public"]["Enums"]["severity"]
          title?: string
          type?: Database["public"]["Enums"]["notification_type"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      objectives: {
        Row: {
          agent_id: string | null
          created_at: string
          department_id: string | null
          description: string | null
          id: string
          period_end: string
          period_start: string
          status: Database["public"]["Enums"]["objective_status"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: string
          period_end: string
          period_start: string
          status?: Database["public"]["Enums"]["objective_status"]
          title: string
          updated_at?: string
        }
        Update: {
          agent_id?: string | null
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: string
          period_end?: string
          period_start?: string
          status?: Database["public"]["Enums"]["objective_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "objectives_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objectives_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      permissions: {
        Row: {
          category: string
          code: string
          created_at: string
          description: string
        }
        ComputedFields: never
        Insert: {
          category: string
          code: string
          created_at?: string
          description: string
        }
        Update: {
          category?: string
          code?: string
          created_at?: string
          description?: string
        }
        Relationships: []
      }
      reports: {
        Row: {
          author_agent_id: string | null
          content: string | null
          created_at: string
          data: NonNullable<Json>
          department_id: string | null
          id: string
          mission_id: string | null
          period_end: string | null
          period_start: string | null
          published_at: string | null
          read_at: string | null
          report_type: Database["public"]["Enums"]["report_type"]
          status: Database["public"]["Enums"]["report_status"]
          storage_path: string | null
          summary: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          author_agent_id?: string | null
          content?: string | null
          created_at?: string
          data?: NonNullable<Json>
          department_id?: string | null
          id?: string
          mission_id?: string | null
          period_end?: string | null
          period_start?: string | null
          published_at?: string | null
          read_at?: string | null
          report_type: Database["public"]["Enums"]["report_type"]
          status?: Database["public"]["Enums"]["report_status"]
          storage_path?: string | null
          summary?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          author_agent_id?: string | null
          content?: string | null
          created_at?: string
          data?: NonNullable<Json>
          department_id?: string | null
          id?: string
          mission_id?: string | null
          period_end?: string | null
          period_start?: string | null
          published_at?: string | null
          read_at?: string | null
          report_type?: Database["public"]["Enums"]["report_type"]
          status?: Database["public"]["Enums"]["report_status"]
          storage_path?: string | null
          summary?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reports_author_agent_id_fkey"
            columns: ["author_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "missions"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          granted_at: string
          permission: string
          role: Database["public"]["Enums"]["user_role"]
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          permission: string
          role: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          granted_at?: string
          permission?: string
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_fkey"
            columns: ["permission"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["code"]
          },
        ]
      }
      user_invitations: {
        Row: {
          accepted_at: string | null
          accepted_user_id: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by_user_id: string | null
          revoked_at: string | null
          role: Database["public"]["Enums"]["user_role"]
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_user_id?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by_user_id?: string | null
          revoked_at?: string | null
          role: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          accepted_at?: string | null
          accepted_user_id?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by_user_id?: string | null
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: [
          {
            foreignKeyName: "user_invitations_accepted_user_id_fkey"
            columns: ["accepted_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_invitations_invited_by_user_id_fkey"
            columns: ["invited_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          created_at: string
          email: string
          full_name: string
          id: string
          is_active: boolean
          job_title: string | null
          last_seen_at: string | null
          mfa_required: boolean
          phone: string | null
          preferences: NonNullable<Json>
          role: Database["public"]["Enums"]["user_role"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          full_name: string
          id: string
          is_active?: boolean
          job_title?: string | null
          last_seen_at?: string | null
          mfa_required?: boolean
          phone?: string | null
          preferences?: NonNullable<Json>
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          is_active?: boolean
          job_title?: string | null
          last_seen_at?: string | null
          mfa_required?: boolean
          phone?: string | null
          preferences?: NonNullable<Json>
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      agent_create_mission: {
        Args: {
          p_agent_id: string
          p_description?: string
          p_due_at?: string
          p_priority?: Database["public"]["Enums"]["mission_priority"]
          p_title: string
        }
        Returns: string
      }
      agent_create_team_mission: {
        Args: {
          p_agent_ids: string[]
          p_description?: string
          p_lead_agent_id: string
          p_priority?: Database["public"]["Enums"]["mission_priority"]
          p_title: string
        }
        Returns: {
          conversation_id: string
          mission_id: string
          reference: string
        }[]
      }
      agent_publish_deliverable: {
        Args: {
          p_agent_id: string
          p_content: string
          p_mission_id: string
          p_summary: string
          p_title: string
        }
        Returns: string
      }
      agent_record_event: {
        Args: {
          p_action: string
          p_agent_id: string
          p_capability?: string
          p_details?: Json
          p_entity_id?: string
          p_entity_type?: string
          p_mission_id?: string
          p_outcome: Database["public"]["Enums"]["activity_outcome"]
        }
        Returns: number
      }
      agent_record_message: {
        Args: {
          p_agent_id?: string
          p_attachments?: Json
          p_content?: string
          p_conversation_id: string
          p_metadata?: Json
          p_reply_to?: string
          p_sender: string
        }
        Returns: string
      }
      agent_record_usage: {
        Args: {
          p_agent_id: string
          p_cost_usd?: number
          p_error_code?: string
          p_input_tokens: number
          p_latency_ms: number
          p_mission_id: string
          p_model: string
          p_output_tokens: number
          p_provider: string
          p_succeeded: boolean
        }
        Returns: number
      }
      agent_request_approval: {
        Args: {
          p_agent_id: string
          p_capability?: string
          p_level?: number
          p_mission_id?: string
          p_proposed_action: Json
          p_rationale: string
          p_summary: string
          p_title: string
        }
        Returns: string
      }
      agent_start_conversation: {
        Args: { p_agent_id: string; p_mission_id?: string; p_title?: string }
        Returns: string
      }
      agent_start_room: {
        Args: {
          p_agent_ids: string[]
          p_kind: string
          p_mission_id?: string
          p_title: string
        }
        Returns: string
      }
      agents_overview: {
        Args: Record<PropertyKey, never>
        Returns: {
          active_missions: number
          agent_id: string
          completed_30d: number
          cost_month_usd: number
          failed_30d: number
          last_activity_at: string
          memory_entries: number
          objectives_active: number
        }[]
      }
      conversation_organize: {
        Args: {
          p_clear_folder?: boolean
          p_folder_id?: string
          p_id: string
          p_pinned?: boolean
        }
        Returns: undefined
      }
      conversation_rewind: {
        Args: {
          p_conversation_id: string
          p_expect_sender?: string
          p_from_message_id: string
        }
        Returns: number
      }
      conversation_set_generated_title: {
        Args: { p_id: string; p_title: string }
        Returns: boolean
      }
      conversation_set_participants: {
        Args: { p_agent_ids: string[]; p_id: string }
        Returns: undefined
      }
      conversation_update: {
        Args: { p_id: string; p_status?: string; p_title?: string }
        Returns: undefined
      }
      invite_user: {
        Args: {
          p_email: string
          p_role: Database["public"]["Enums"]["user_role"]
        }
        Returns: string
      }
      list_my_sessions: {
        Args: Record<PropertyKey, never>
        Returns: {
          aal: string
          created_at: string
          id: string
          ip: string
          last_seen_at: string
          user_agent: string
        }[]
      }
      mission_analytics: {
        Args: { p_bucket?: string; p_from?: string; p_to?: string }
        Returns: Json
      }
      mission_comment_add: {
        Args: { p_agent_id?: string; p_body: string; p_mission: string; p_parent?: string }
        Returns: string
      }
      agent_runtime_overview: { Args: Record<PropertyKey, never>; Returns: Json }
      consistency_check: { Args: Record<PropertyKey, never>; Returns: Json }
      engine_beat: { Args: { p_info?: Json; p_worker: string }; Returns: undefined }
      indicator_evaluate: {
        Args: { p_indicator: string; p_operator: string; p_threshold: number }
        Returns: Json
      }
      job_cancel: { Args: { p_id: string }; Returns: undefined }
      job_claim: { Args: { p_kinds?: string[]; p_worker: string }; Returns: Json }
      job_complete: { Args: { p_id: string; p_result?: Json; p_worker: string }; Returns: boolean }
      job_enqueue: {
        Args: {
          p_agent_id?: string
          p_key?: string
          p_kind: string
          p_mission_id?: string
          p_payload?: Json
          p_priority?: number
          p_run_at?: string
          p_title: string
        }
        Returns: string
      }
      job_fail: {
        Args: { p_error: string; p_id: string; p_retryable?: boolean; p_worker: string }
        Returns: string
      }
      job_heartbeat: { Args: { p_id: string; p_worker: string }; Returns: boolean }
      job_log_add: {
        Args: { p_data?: Json; p_id: string; p_level: string; p_message: string; p_step: string }
        Returns: undefined
      }
      job_policy_save: { Args: { p_data: Json; p_kind: string }; Returns: undefined }
      job_retry: { Args: { p_id: string }; Returns: undefined }
      jobs_reap_stale: { Args: Record<PropertyKey, never>; Returns: number }
      scheduled_task_delete: { Args: { p_id: string }; Returns: undefined }
      scheduled_task_run_now: { Args: { p_id: string }; Returns: string }
      scheduled_task_save: { Args: { p_data: Json; p_id: string | null }; Returns: string }
      scheduled_task_set_enabled: { Args: { p_enabled: boolean; p_id: string }; Returns: undefined }
      scheduler_tick: { Args: Record<PropertyKey, never>; Returns: Json }
      mission_comment_delete: { Args: { p_id: string }; Returns: undefined }
      mission_deliverable_review: {
        Args: { p_decision: string; p_id: string; p_note?: string }
        Returns: undefined
      }
      mission_deliverable_submit: {
        Args: {
          p_agent_id?: string
          p_content: string
          p_kind: string
          p_mission: string
          p_summary?: string
          p_title: string
        }
        Returns: string
      }
      mission_schedule_delete: { Args: { p_id: string }; Returns: undefined }
      mission_schedule_save: { Args: { p_data: Json; p_id: string | null }; Returns: string }
      mission_schedule_set_enabled: {
        Args: { p_enabled: boolean; p_id: string }
        Returns: undefined
      }
      mission_schedules_run_due: { Args: Record<PropertyKey, never>; Returns: number }
      mission_template_delete: { Args: { p_id: string }; Returns: undefined }
      mission_template_from_mission: {
        Args: { p_department_id?: string; p_mission: string; p_name: string }
        Returns: string
      }
      mission_template_launch: {
        Args: { p_due_at?: string; p_template: string }
        Returns: string
      }
      mission_template_save: { Args: { p_data: Json; p_id: string | null }; Returns: string }
      mission_comment: {
        Args: { p_id: string; p_note: string }
        Returns: undefined
      }
      mission_create: {
        Args: {
          p_assignments?: Json
          p_deliverable?: string
          p_description?: string
          p_due_at?: string
          p_metadata?: Json
          p_objective?: string
          p_priority?: Database["public"]["Enums"]["mission_priority"]
          p_title: string
        }
        Returns: string
      }
      mission_delete: { Args: { p_id: string }; Returns: undefined }
      mission_set_assignments: {
        Args: { p_assignments: Json; p_id: string }
        Returns: undefined
      }
      mission_transition: {
        Args: {
          p_id: string
          p_note?: string
          p_result_summary?: string
          p_to: Database["public"]["Enums"]["mission_status"]
        }
        Returns: undefined
      }
      mission_update: {
        Args: { p_id: string; p_patch: Json }
        Returns: undefined
      }
      my_permissions: { Args: Record<PropertyKey, never>; Returns: string[] }
      record_activity: {
        Args: {
          p_action: string
          p_actor_user?: string
          p_details?: Json
          p_entity_id?: string
          p_entity_type?: string
          p_outcome?: Database["public"]["Enums"]["activity_outcome"]
          p_request_id?: string
        }
        Returns: number
      }
      record_file_download: { Args: { p_id: string }; Returns: undefined }
      reset_app_setting: { Args: { p_key: string }; Returns: undefined }
      revoke_invitation: { Args: { p_id: string }; Returns: boolean }
      revoke_my_session: { Args: { target: string }; Returns: boolean }
      search_conversations: {
        Args: {
          p_agent_id?: string
          p_kind?: string
          p_limit?: number
          p_query: string
          p_status?: string
        }
        Returns: {
          conversation_id: string
          kind: string
          last_message_at: string
          message_id: string
          rank: number
          snippet: string
          status: string
          title: string
        }[]
      }
      search_messages: {
        Args: {
          p_agent_id?: string
          p_from?: string
          p_limit?: number
          p_offset?: number
          p_query?: string
          p_sort?: string
          p_status?: string
          p_to?: string
          p_type?: string
        }
        Returns: {
          content: string
          conversation_id: string
          conversation_kind: string
          conversation_status: string
          conversation_title: string
          created_at: string
          message_id: string
          message_kind: string
          message_type: string
          rank: number
          sender_agent_id: string
          sender_name: string
          sender_type: string
          snippet: string
          total_count: number
        }[]
      }
      set_app_setting: {
        Args: { p_key: string; p_value: Json }
        Returns: undefined
      }
      set_role_permission: {
        Args: {
          p_granted: boolean
          p_permission: string
          p_role: Database["public"]["Enums"]["user_role"]
        }
        Returns: undefined
      }
      set_user_active: {
        Args: { p_active: boolean; p_user: string }
        Returns: undefined
      }
      set_user_role: {
        Args: {
          p_role: Database["public"]["Enums"]["user_role"]
          p_user: string
        }
        Returns: undefined
      }
    }
    Enums: {
      activity_outcome: "success" | "denied" | "failed" | "pending_approval"
      actor_type: "user" | "agent" | "system" | "integration"
      agent_kind: "director" | "specialist"
      agent_status: "draft" | "active" | "paused" | "retired"
      agent_template_kind: "personality" | "instructions"
      ai_model_provider: "openai" | "anthropic" | "deepseek"
      approval_status:
        | "pending"
        | "approved"
        | "rejected"
        | "changes_requested"
        | "expired"
        | "cancelled"
        | "executed"
      content_format: "markdown" | "plain"
      conversation_kind: "direct" | "group" | "meeting" | "mission"
      conversation_status: "open" | "archived"
      file_category:
        | "report"
        | "mission_attachment"
        | "agent_document"
        | "other"
      integration_provider:
        | "openai"
        | "anthropic"
        | "deepseek"
        | "elevenlabs"
        | "zoho"
        | "n8n"
        | "mcp"
        | "email"
        | "other"
      integration_status: "not_configured" | "active" | "error" | "disabled"
      job_status: "queued" | "running" | "succeeded" | "failed" | "cancelled"
      kpi_direction: "higher_is_better" | "lower_is_better" | "target_is_best"
      measurement_source: "system" | "agent" | "integration" | "manual"
      memory_kind: "exchange" | "mission" | "decision" | "learning" | "summary"
      memory_scope: "working" | "long_term"
      memory_visibility: "private" | "department" | "organization"
      mission_priority: "low" | "normal" | "high" | "critical"
      mission_role: "lead" | "contributor" | "reviewer"
      mission_status:
        | "draft"
        | "pending"
        | "in_progress"
        | "awaiting_approval"
        | "validated"
        | "blocked"
        | "completed"
        | "failed"
        | "cancelled"
      notification_type:
        | "approval_required"
        | "alert"
        | "report_published"
        | "mission_update"
        | "system"
      objective_status: "draft" | "active" | "achieved" | "missed" | "cancelled"
      report_status: "draft" | "published" | "archived"
      report_type:
        | "daily"
        | "weekly"
        | "monthly"
        | "financial"
        | "commercial"
        | "marketing"
        | "operational"
        | "ad_hoc"
      severity: "info" | "warning" | "critical"
      user_role: "executive" | "administrator" | "observer"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      activity_outcome: ["success", "denied", "failed", "pending_approval"],
      actor_type: ["user", "agent", "system", "integration"],
      agent_kind: ["director", "specialist"],
      agent_status: ["draft", "active", "paused", "retired"],
      agent_template_kind: ["personality", "instructions"],
      ai_model_provider: ["openai", "anthropic", "deepseek"],
      approval_status: [
        "pending",
        "approved",
        "rejected",
        "changes_requested",
        "expired",
        "cancelled",
        "executed",
      ],
      content_format: ["markdown", "plain"],
      conversation_kind: ["direct", "group", "meeting", "mission"],
      conversation_status: ["open", "archived"],
      file_category: [
        "report",
        "mission_attachment",
        "agent_document",
        "other",
      ],
      integration_provider: [
        "openai",
        "anthropic",
        "deepseek",
        "elevenlabs",
        "zoho",
        "n8n",
        "mcp",
        "email",
        "other",
      ],
      integration_status: ["not_configured", "active", "error", "disabled"],
      job_status: ["queued", "running", "succeeded", "failed", "cancelled"],
      kpi_direction: ["higher_is_better", "lower_is_better", "target_is_best"],
      measurement_source: ["system", "agent", "integration", "manual"],
      memory_kind: ["exchange", "mission", "decision", "learning", "summary"],
      memory_scope: ["working", "long_term"],
      memory_visibility: ["private", "department", "organization"],
      mission_priority: ["low", "normal", "high", "critical"],
      mission_role: ["lead", "contributor", "reviewer"],
      mission_status: [
        "draft",
        "pending",
        "in_progress",
        "awaiting_approval",
        "validated",
        "blocked",
        "completed",
        "failed",
        "cancelled",
      ],
      notification_type: [
        "approval_required",
        "alert",
        "report_published",
        "mission_update",
        "system",
      ],
      objective_status: ["draft", "active", "achieved", "missed", "cancelled"],
      report_status: ["draft", "published", "archived"],
      report_type: [
        "daily",
        "weekly",
        "monthly",
        "financial",
        "commercial",
        "marketing",
        "operational",
        "ad_hoc",
      ],
      severity: ["info", "warning", "critical"],
      user_role: ["executive", "administrator", "observer"],
    },
  },
} as const
