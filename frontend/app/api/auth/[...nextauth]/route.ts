import type { NextRequest } from "next/server";
import NextAuth from "next-auth";
import { buildAuthOptions } from "@/core/auth";

type NextAuthRouteContext = {
  params: Promise<{ nextauth: string[] }>;
};

export function GET(request: NextRequest, context: NextAuthRouteContext) {
  return NextAuth(request, context, buildAuthOptions());
}

export function POST(request: NextRequest, context: NextAuthRouteContext) {
  return NextAuth(request, context, buildAuthOptions());
}
