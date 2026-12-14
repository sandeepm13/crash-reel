import { z } from "zod";
import { IsoDateTime, ObjectIdString } from "./common.js";

export const DiscoveredServiceSchema = z.object({
  name: z.string().min(1).max(255),
  unit: z.string().min(1).max(255),
  state: z.string().max(50),
});

export const DiscoveredContainerSchema = z.object({
  name: z.string().min(1).max(255),
  image: z.string().max(500),
  state: z.string().max(50),
});

export const DiscoveredPortSchema = z.object({
  port: z.number().int().min(1).max(65_535),
  protocol: z.enum(["tcp", "udp"]),
  process: z.string().max(255),
});

export const DiscoveredSoftwareSchema = z.object({
  name: z.string().min(1).max(100),
  version: z.string().max(100),
  logPaths: z.array(z.string().max(1024)).max(50),
});

/** serverId and sentAt let ingest check ownership and build an idempotent job id. */
export const DiscoverySchema = z.object({
  serverId: ObjectIdString,
  sentAt: IsoDateTime,
  services: z.array(DiscoveredServiceSchema).max(1000),
  containers: z.array(DiscoveredContainerSchema).max(500),
  ports: z.array(DiscoveredPortSchema).max(1000),
  software: z.array(DiscoveredSoftwareSchema).max(100),
});
export type Discovery = z.infer<typeof DiscoverySchema>;
export type DiscoveredService = z.infer<typeof DiscoveredServiceSchema>;
export type DiscoveredContainer = z.infer<typeof DiscoveredContainerSchema>;
export type DiscoveredPort = z.infer<typeof DiscoveredPortSchema>;
export type DiscoveredSoftware = z.infer<typeof DiscoveredSoftwareSchema>;
