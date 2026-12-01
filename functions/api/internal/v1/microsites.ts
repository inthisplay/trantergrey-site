import type { AdminEnvironment } from '../../../_lib/admin';
import { micrositeHttp } from '../../../_lib/microsites/http';
export const onRequest=({request,env}:{request:Request;env:AdminEnvironment})=>micrositeHttp(request,env);
