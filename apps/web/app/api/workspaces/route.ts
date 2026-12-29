import { extractIdempotencyKey } from '@/lib/api/idempotency';
import { workspaceBody, workspaceResponse, workspaceRpc, workspaceString } from '@/lib/workspaces';
export async function GET(request: Request) {
  return workspaceResponse(request, (auth) => workspaceRpc(auth.userId, 'list'));
}
export async function POST(request: Request) {
  return workspaceResponse(request, async (auth) => {
    const body = await workspaceBody(request);
    const idempotencyKey = extractIdempotencyKey(request, body);
    return workspaceRpc(auth.userId, 'create', null, {
      name: workspaceString(body.name, 'workspace name'),
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
    });
  });
}
