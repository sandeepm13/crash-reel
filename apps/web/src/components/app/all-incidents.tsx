"use client";

import { useAllIncidents } from "@/lib/api/hooks";
import { IncidentRows } from "./incident-list";

export function AllIncidents() {
  return <IncidentRows query={useAllIncidents()} />;
}
