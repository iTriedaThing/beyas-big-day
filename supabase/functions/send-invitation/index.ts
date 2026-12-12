import { handleInvitation } from './mail.js';

Deno.serve((request: Request) => handleInvitation(request, (name: string) => Deno.env.get(name)));
