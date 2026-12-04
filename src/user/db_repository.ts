import prisma from "@/lib/prisma";
import { CreateUserParams, User } from "./types";
import { response } from "@/lib/types";
import type { UpdateCompanyUserInput } from "@/user/schemas/update-company-user-schema";

export const getUserByEmail = async (
  email: string,
): Promise<response<CreateUserParams>> => {
  try {
    const user = await prisma().user.findUnique({ where: { email } });
    if (!user) return { success: false, message: "User not found" };

    return {
      success: true,
      data: {
        ...user,
        companyId: user.companyId || "some_company_id",
        role: user.role,
        active: user.active,
      },
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const createUser = async (
  user: CreateUserParams,
): Promise<response<User>> => {
  try {
    const { password, ...persistedUser } = await prisma().user.create({
      data: { ...user, password: user.password },
    });

    return {
      success: true,
      data: { ...persistedUser, companyId: persistedUser.id! },
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

const companyUserSelect = {
  id: true,
  companyId: true,
  name: true,
  email: true,
  role: true,
  active: true,
} as const;

type PersistedCompanyUser = {
  id: string;
  companyId: string | null;
  name: string | null;
  email: string;
  role: User["role"];
  active: boolean;
};

const toCompanyUser = (
  user: PersistedCompanyUser,
  companyId: string,
): User => ({ ...user, companyId: user.companyId ?? companyId });

export const findCompanyUsers = async (
  companyId: string,
): Promise<response<User[]>> => {
  try {
    const users = await prisma().user.findMany({
      where: { companyId, role: { not: "SELLER" } },
      select: companyUserSelect,
      orderBy: [{ active: "desc" }, { name: "asc" }, { email: "asc" }],
    });

    return {
      success: true,
      data: users.map((user) => toCompanyUser(user, companyId)),
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const findCompanyUser = async (
  companyId: string,
  userId: string,
): Promise<response<User | null>> => {
  try {
    const user = await prisma().user.findFirst({
      where: { id: userId, companyId },
      select: companyUserSelect,
    });

    return { success: true, data: user ? toCompanyUser(user, companyId) : null };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const countActiveAdmins = async (
  companyId: string,
): Promise<response<number>> => {
  try {
    const count = await prisma().user.count({
      where: { companyId, role: "ADMIN", active: true },
    });

    return { success: true, data: count };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const updateCompanyUser = async (
  companyId: string,
  userId: string,
  data: UpdateCompanyUserInput,
): Promise<response<User>> => {
  try {
    const user = await prisma().user.update({
      where: { id: userId, companyId },
      data: { name: data.name, role: data.role, active: data.active },
      select: companyUserSelect,
    });

    return { success: true, data: toCompanyUser(user, companyId) };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};

export const updatePassword = async (
  userId: string,
  newPassword: string,
): Promise<response<User>> => {
  try {
    const { password, ...persistedUser } = await prisma().user.update({
      where: { id: userId },
      data: { password: newPassword },
    });

    return {
      success: true,
      data: {
        ...persistedUser,
        companyId: persistedUser.companyId || "some_company_id",
      },
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
};
