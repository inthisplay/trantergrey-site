import type { AdminEnvironment } from '../_lib/admin';
import { integrationRequest } from '../_lib/integration-request';
import { fullDraftPreview } from '../_lib/microsites/full-preview';
export const onRequest = ({request,env}:{request:Request;env:AdminEnvironment}) => integrationRequest({request,env,next:()=>fullDraftPreview(request,env)});
