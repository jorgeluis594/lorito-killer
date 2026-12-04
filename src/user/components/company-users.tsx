"use client";

import { Pencil } from "lucide-react";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as z from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/shared/components/ui/form";
import { Input } from "@/shared/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { Switch } from "@/shared/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { useToast } from "@/shared/components/ui/use-toast";
import { ROLE_LABELS } from "@/authorization/types";
import { updateUser } from "@/user/actions";
import { COMPANY_USER_ROLES } from "@/user/schemas/update-company-user-schema";
import { useAssignableRoles } from "@/user/components/use-assignable-roles";
import type { User } from "@/user/types";

const editUserSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { message: "Ingresa el nombre" })
    .max(100, { message: "El nombre no puede superar 100 caracteres" }),
  role: z.enum(COMPANY_USER_ROLES, { required_error: "Selecciona un rol" }),
  active: z.boolean(),
});

type EditUserFormValue = z.infer<typeof editUserSchema>;

type CompanyUsersProps = {
  users: User[];
  currentUserId: string;
};

export default function CompanyUsers({
  users,
  currentUserId,
}: CompanyUsersProps) {
  const [editingUser, setEditingUser] = useState<User | null>(null);

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Nombre</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Rol</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead className="w-[92px]" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={5}
                className="py-8 text-center text-muted-foreground"
              >
                No hay usuarios creados.
              </TableCell>
            </TableRow>
          ) : (
            users.map((user) => (
              <TableRow key={user.id}>
                <TableCell className="font-medium">
                  {user.name || (
                    <span className="text-muted-foreground">Sin nombre</span>
                  )}
                  {user.id === currentUserId && (
                    <span className="text-muted-foreground"> (tú)</span>
                  )}
                </TableCell>
                <TableCell className="break-all">{user.email}</TableCell>
                <TableCell>{ROLE_LABELS[user.role]}</TableCell>
                <TableCell>
                  <Badge variant={user.active ? "default" : "secondary"}>
                    {user.active ? "Activo" : "Inactivo"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditingUser(user)}
                  >
                    <Pencil className="mr-2 h-4 w-4" />
                    Editar
                  </Button>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      <Dialog
        open={editingUser !== null}
        onOpenChange={(open) => {
          if (!open) setEditingUser(null);
        }}
      >
        <DialogContent className="sm:max-w-[425px]">
          {editingUser && (
            <EditUserForm
              key={editingUser.id}
              user={editingUser}
              isCurrentUser={editingUser.id === currentUserId}
              onDone={() => setEditingUser(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function EditUserForm({
  user,
  isCurrentUser,
  onDone,
}: {
  user: User;
  isCurrentUser: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [isSaving, startSaving] = useTransition();
  const availableRoles = useAssignableRoles(user.role);

  const form = useForm<EditUserFormValue>({
    resolver: zodResolver(editUserSchema),
    defaultValues: {
      name: user.name ?? "",
      role: user.role as EditUserFormValue["role"],
      active: user.active,
    },
  });

  const onSubmit = (data: EditUserFormValue) => {
    startSaving(async () => {
      const response = await updateUser(user.id, data);

      if (!response.success) {
        toast({
          title: "Error",
          description: response.message,
          variant: "destructive",
        });
        return;
      }

      toast({
        title: "Usuario actualizado",
        description: `${response.data.name} quedo como ${ROLE_LABELS[response.data.role]}`,
      });
      onDone();
      router.refresh();
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Editar usuario</DialogTitle>
        <DialogDescription className="break-all">{user.email}</DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="flex w-full flex-col gap-4"
        >
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Nombre</FormLabel>
                <FormControl>
                  <Input
                    placeholder="Nombre que se vera en caja y comandas"
                    disabled={isSaving}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="role"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Rol</FormLabel>
                <Select
                  onValueChange={field.onChange}
                  defaultValue={field.value}
                  disabled={isSaving}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Selecciona un rol" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {availableRoles.map((role) => (
                      <SelectItem key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="active"
            render={({ field }) => (
              <FormItem className="flex flex-row items-center justify-between gap-4 rounded-md border p-3">
                <div className="space-y-1">
                  <FormLabel>Activo</FormLabel>
                  <FormDescription>
                    {isCurrentUser
                      ? "No puedes desactivar tu propia cuenta."
                      : "Un usuario inactivo no puede iniciar sesion."}
                  </FormDescription>
                </div>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={isSaving || isCurrentUser}
                  />
                </FormControl>
              </FormItem>
            )}
          />
          <DialogFooter>
            <Button type="submit" disabled={isSaving}>
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </Form>
    </>
  );
}
