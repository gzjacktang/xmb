import { z } from 'zod';

const port = z.number().int().min(1).max(65535);
const nonNegativeInt = z.number().int().min(0);
const absolutePath = z.string().regex(/^\//, 'pages.settings.validation.pathLeadingSlash');

export const AllSettingSchema = z.object({
  webListen: z.string().optional(),
  webDomain: z.string().optional(),
  webPort: port.optional(),
  webCertFile: z.string().optional(),
  webKeyFile: z.string().optional(),
  webBasePath: absolutePath.optional(),
  sessionMaxAge: z.number().int().min(1).max(525600).optional(),
  trustedProxyCIDRs: z.string().optional(),
  panelOutbound: z.string().optional(),
  pageSize: z.number().int().min(0).max(1000).optional(),
  expireDiff: nonNegativeInt.optional(),
  trafficDiff: nonNegativeInt.max(100).optional(),
  datepicker: z.enum(['gregorian', 'jalalian']).optional(),
  twoFactorEnable: z.boolean().optional(),
  twoFactorToken: z.string().optional(),
  xrayTemplateConfig: z.string().optional(),
  externalTrafficInformEnable: z.boolean().optional(),
  externalTrafficInformURI: z.string().optional(),
  restartXrayOnClientDisable: z.boolean().optional(),
  agentAutoUpgrade: z.boolean().optional(),
  subPath: z.string().optional(),
  subNoPort: z.boolean().optional(),
  subURI: z
    .string()
    .refine(
      (val) => {
        const trimmed = val.trim();
        if (!trimmed) return true;
        try {
          const parsed = new URL(trimmed);
          return (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            Boolean(parsed.hostname) &&
            !parsed.username &&
            !parsed.password &&
            !parsed.search &&
            !parsed.hash
          );
        } catch {
          return false;
        }
      },
      '需以 http:// 或 https:// 开头，且不能包含查询参数',
    )
    .optional(),
  publicBaseURL: z
    .string()
    .refine(
      (val) => {
        const trimmed = val.trim();
        if (!trimmed) return true;
        try {
          const parsed = new URL(trimmed);
          const cleanPath = parsed.pathname.replace(/\/+$/, '');
          return (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            Boolean(parsed.hostname) &&
            !parsed.username &&
            !parsed.password &&
            !parsed.search &&
            !parsed.hash &&
            cleanPath === ''
          );
        } catch {
          return false;
        }
      },
      '面板对外地址需为 http(s)://主机[:端口] 格式，不能包含路径或查询参数',
    )
    .optional(),
  agentConnectMode: z.enum(['direct', 'cdn']).optional(),
  agentDirectHost: z.string().optional(),
  trustCloudflare: z.boolean().optional(),
  timeLocation: z.string().optional(),
  hasTwoFactorToken: z.boolean().optional(),
  hasApiToken: z.boolean().optional(),
  hasWarpSecret: z.boolean().optional(),
  masterPublicKey: z.string().optional(),
})
  .loose()
  .superRefine((data, ctx) => {
    if (data.agentConnectMode === 'cdn' && !(data.publicBaseURL ?? '').trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['publicBaseURL'],
        message: '选择「经 CDN / 反代」模式前，请先填写面板对外地址',
      });
    }
  });

export type AllSettingInput = z.infer<typeof AllSettingSchema>;
