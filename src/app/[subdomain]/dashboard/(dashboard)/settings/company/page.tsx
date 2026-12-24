import { Separator } from "@/shared/components/ui/separator";
import CompanyForm from "@/company/components/company-form";
import { getSession } from "@/lib/auth";
import { getCompany } from "@/company/db_repository";
import { notFound } from "next/navigation";
import NewUserModal from "@/company/components/new-user-modal";
import { Label } from "@/shared/components/ui/label";
import SignOutRedirection from "@/shared/components/sign-out-redirection";
import CreateCompanyWithAdminForm from "@/company/components/create-company-with-admin-form";
import { requirePermission } from "@/authorization/server";
import { findCompanyUsers } from "@/user/db_repository";
import CompanyUsers from "@/user/components/company-users";

export const revalidate = 0;

export default async function CompanySettingsPage() {
  const session = await getSession();
  if (!session.user) return <SignOutRedirection />;

  const companyResponse = await getCompany(session.user.companyId);

  if (!companyResponse.success) {
    notFound();
    return;
  }

  const canReadUsers = (await requirePermission("users", "read")).success;
  const usersResponse = canReadUsers
    ? await findCompanyUsers(session.user.companyId)
    : null;

  return (
    <div>
      <h3 className="text-lg font-medium">Empresa</h3>
      <p className="text-sm text-muted-foreground">
        Edita los datos de tu empresa y crea nuevos usuarios
      </p>
      <Separator className="my-4"/>
      <CompanyForm company={companyResponse.data}/>
      {usersResponse && (
        <>
          <Separator className="mt-6 mb-6"/>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <Label className="block">Usuarios</Label>
              <p className="text-sm text-muted-foreground">
                El nombre se muestra en Caja chica y como responsable en las
                comandas.
              </p>
            </div>
            <NewUserModal/>
          </div>
          {usersResponse.success ? (
            <CompanyUsers
              users={usersResponse.data}
              currentUserId={session.user.id}
            />
          ) : (
            <p className="text-sm text-destructive">{usersResponse.message}</p>
          )}
        </>
      )}
      <Separator className="mt-6 mb-6"/>
      <CreateCompanyWithAdminForm/>
    </div>
  );
}
