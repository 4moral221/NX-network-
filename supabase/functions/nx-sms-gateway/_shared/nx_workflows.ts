import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

const TIMEOUT_HOURS = 48;

export type WorkflowStatus = "active" | "closed" | "failed" | "expired";

export interface NxWorkflow {
  id: string;
  resource_type: string;
  resource_id: string | null;
  merchant_id: string | null;
  customer_id: string | null;
  status: WorkflowStatus;
  created_at: string;
  last_activity_at: string;
  closed_at: string | null;
  metadata: Record<string, unknown>;
}

let _client: SupabaseClient | null = null;

function getClient(): SupabaseClient {
  if (_client) return _client;
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env vars");
  }
  _client = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  return _client;
}

export async function createWorkflow(params: {
  resource_type: string;
  resource_id?: string;
  merchant_id?: string;
  customer_id?: string;
  metadata?: Record<string, unknown>;
}): Promise<NxWorkflow> {
  const client = getClient();
  const { data, error } = await client
    .from("nx_workflows")
    .insert({
      resource_type: params.resource_type,
      resource_id: params.resource_id ?? null,
      merchant_id: params.merchant_id ?? null,
      customer_id: params.customer_id ?? null,
      metadata: params.metadata ?? {},
    })
    .select()
    .single();

  if (error) throw new Error(`[createWorkflow] insert failed: ${error.message}`);
  return data as NxWorkflow;
}

export async function findActiveWorkflow(params: {
  resource_type: string;
  resource_id?: string;
  merchant_id?: string;
}): Promise<NxWorkflow | null> {
  const client = getClient();

  let query = client
    .from("nx_workflows")
    .select()
    .eq("resource_type", params.resource_type)
    .eq("status", "active");

  if (params.resource_id) {
    query = query.eq("resource_id", params.resource_id);
  } else if (params.merchant_id) {
    query = query.eq("merchant_id", params.merchant_id);
  } else {
    throw new Error("[findActiveWorkflow] requires resource_id or merchant_id");
  }

  const { data, error } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();

  if (error) throw new Error(`[findActiveWorkflow] query failed: ${error.message}`);
  if (!data) return null;

  const workflow = data as NxWorkflow;
  const lastActivity = new Date(workflow.last_activity_at).getTime();
  const ageHours = (Date.now() - lastActivity) / (1000 * 60 * 60);

  if (ageHours > TIMEOUT_HOURS) {
    await client
      .from("nx_workflows")
      .update({ status: "expired", closed_at: new Date().toISOString() })
      .eq("id", workflow.id);
    return null;
  }

  return workflow;
}

export async function touchWorkflow(workflowId: string): Promise<void> {
  const client = getClient();
  const { error } = await client
    .from("nx_workflows")
    .update({ last_activity_at: new Date().toISOString() })
    .eq("id", workflowId)
    .eq("status", "active");

  if (error) console.error(`[touchWorkflow] update failed: ${error.message}`, { workflowId });
}

export async function closeWorkflow(
  workflowId: string,
  status: "closed" | "failed",
): Promise<void> {
  const client = getClient();
  const { error } = await client
    .from("nx_workflows")
    .update({ status, closed_at: new Date().toISOString() })
    .eq("id", workflowId);

  if (error) console.error(`[closeWorkflow] update failed: ${error.message}`, { workflowId, status });
}
