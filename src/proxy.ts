import { type NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { getDefaultRouteForRole } from "@/authorization/default-route";
import { hasPermission } from "@/authorization/helpers";
import { getRoutePermission } from "@/authorization/route-permissions";
import type { UserRole } from "@/authorization/types";

export const config = {
  matcher: [
    "/",
    "/((?!api/|_next/|_static/|_vercel|vendor/|[\\w-]+\\.\\w+).+)",
    "/dashboard/:path*",
  ],
};

export default async function proxy(req: NextRequest) {
  const url = req.nextUrl;
  const isMaintenancePage =
    url.pathname === "/maintenance" || url.pathname.startsWith("/maintenance/");
  const isMaintenanceMode =
    process.env.MAINTENANCE_MODE?.toLowerCase() === "true";

  if (isMaintenanceMode) {
    if (isMaintenancePage) {
      return NextResponse.next();
    }

    return NextResponse.rewrite(new URL("/maintenance", req.url));
  }

  if (isMaintenancePage) {
    return NextResponse.next();
  }

  const hostname = req.headers.get("host")!;

  const subdomain =
    process.env.PREVIEW === "true" ? "fantastidog" : hostname.split(".")[0];

  const token = await getToken({ req });

  if (
    !token &&
    url.pathname.startsWith("/dashboard") &&
    !url.pathname.startsWith("/login")
  ) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  // Route protection for dashboard pages
  if (token && url.pathname.startsWith("/dashboard")) {
    const role = token.role as UserRole | undefined;

    // Block inactive users
    if (token.active === false) {
      return NextResponse.redirect(new URL("/login", req.url));
    }

    if (role) {
      const permission = getRoutePermission(url.pathname);
      if (
        permission &&
        !hasPermission(role, permission.resource, permission.action)
      ) {
        const defaultRoute = getDefaultRouteForRole(role);
        if (defaultRoute === "/login") {
          return NextResponse.redirect(new URL("/login", req.url));
        }
        return NextResponse.redirect(new URL(defaultRoute, req.url));
      }
    }
  }

  return NextResponse.rewrite(
    new URL(
      `/${subdomain}${url.pathname}?${url.searchParams.toString()}`,
      req.url,
    ),
  );
}
