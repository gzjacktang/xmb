import { z } from 'zod';

export const DefaultsPayloadSchema = z.object({
  expireDiff: z.number().optional(),
  trafficDiff: z.number().optional(),
  pageSize: z.number().optional(),
  datepicker: z.enum(['gregorian', 'jalalian']).optional(),
  ipLimitEnable: z.boolean().optional(),
  accessLogEnable: z.boolean().optional(),
  webDomain: z.string().optional(),
  subPath: z.string().optional(),
  subNoPort: z.boolean().optional(),
  subURI: z.string().optional(),
  publicBaseURL: z.string().optional(),
  agentConnectMode: z.enum(['direct', 'cdn']).optional(),
  agentDirectHost: z.string().optional(),
  trustCloudflare: z.boolean().optional(),
}).loose();

export type DefaultsPayload = z.infer<typeof DefaultsPayloadSchema>;
