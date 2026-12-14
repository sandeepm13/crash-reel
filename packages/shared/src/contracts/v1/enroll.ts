import { z } from "zod";
import { ObjectIdString } from "./common.js";

export const EnrollRequestSchema = z.object({
  token: z.string().min(16).max(256),
  hostname: z.string().min(1).max(255),
  os: z.object({
    name: z.string().min(1).max(100),
    version: z.string().max(100),
    kernel: z.string().max(200),
  }),
  agentVersion: z.string().min(1).max(32),
});
export type EnrollRequest = z.infer<typeof EnrollRequestSchema>;

export const EnrollResponseSchema = z.object({
  serverId: ObjectIdString,
  apiKey: z.string().startsWith("bb_").min(20).max(100),
});
export type EnrollResponse = z.infer<typeof EnrollResponseSchema>;
