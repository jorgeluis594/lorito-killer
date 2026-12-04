import { userExists } from "@/cash-shift/db_repository";
import { findWorkingCashShift } from "@/cash-shift/use-cases/find-working-cash-shift";
import { getSession } from "@/lib/auth";
import { NextResponse } from "next/server";

export const revalidate = 0;

export async function GET() {
  const session = await getSession();

  if (!session?.user?.id) {
    return NextResponse.json(
      { success: false, message: "Unathenticated user" },
      { status: 401 },
    );
  }

  if (!(await userExists(session.user.id))) {
    return NextResponse.json(
      { success: false, message: "Unathenticated user" },
      { status: 401 },
    );
  }

  const response = await findWorkingCashShift(session.user);
  return NextResponse.json(response, { status: response.success ? 200 : 404 });
}
