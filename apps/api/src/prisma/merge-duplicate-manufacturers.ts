import "dotenv/config";
import { prisma } from "../repositories/prismaClient";

/**
 * ADR 0018 (N5, #37): a one-off, run-by-hand script - never part of CI, and
 * never run automatically by the uniqueness migration itself, which instead
 * fails loudly and points here if it finds any duplicate (see that
 * migration's own `DO` block). Run with no flags to just list what it
 * would do; nothing is written unless `--apply` is passed, and even then
 * only after this has printed every group for review.
 *
 * Usage: npx tsx src/prisma/merge-duplicate-manufacturers.ts [--apply]
 */
async function main() {
  const apply = process.argv.includes("--apply");

  const nameGroups = await findDuplicateGroups("nameKey");
  const emailGroups = await findDuplicateGroups("contactEmailKey");

  if (nameGroups.length === 0 && emailGroups.length === 0) {
    console.log("No duplicate manufacturers found.");
    return;
  }

  printGroups("Duplicate name", nameGroups);
  printGroups("Duplicate contact email", emailGroups);

  if (!apply) {
    console.log("\nDry run only - re-run with --apply to merge the groups above.");
    return;
  }

  // A manufacturer can appear in both a name-duplicate group and an
  // email-duplicate group - merge name groups first, then re-derive email
  // groups fresh (the earlier merge may have already resolved some).
  for (const group of nameGroups) {
    await mergeGroup(group);
  }
  for (const group of await findDuplicateGroups("contactEmailKey")) {
    await mergeGroup(group);
  }

  console.log("\nDone.");
}

interface ManufacturerRow {
  id: string;
  name: string;
  createdAt: Date;
}

interface DuplicateGroup {
  key: string;
  members: ManufacturerRow[];
}

async function findDuplicateGroups(key: "nameKey" | "contactEmailKey"): Promise<DuplicateGroup[]> {
  // Selects both keys always, rather than a dynamic `[key]: true` - Prisma's
  // select type needs a literal property name to infer the right row shape.
  const rows = await prisma.manufacturerMaster.findMany({
    where: key === "contactEmailKey" ? { contactEmailKey: { not: null } } : {},
    select: { id: true, name: true, createdAt: true, nameKey: true, contactEmailKey: true },
    orderBy: { createdAt: "asc" },
  });

  const byKey = new Map<string, ManufacturerRow[]>();
  for (const row of rows) {
    const groupKey = key === "contactEmailKey" ? row.contactEmailKey : row.nameKey;
    if (groupKey === null) continue;
    const members = byKey.get(groupKey) ?? [];
    members.push({ id: row.id, name: row.name, createdAt: row.createdAt });
    byKey.set(groupKey, members);
  }

  return [...byKey.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([key, members]) => ({ key, members }));
}

function printGroups(label: string, groups: DuplicateGroup[]) {
  for (const group of groups) {
    console.log(`\n${label} group "${group.key}":`);
    for (const member of group.members) {
      console.log(`  ${member.id}  ${member.name}  (created ${member.createdAt.toISOString()})`);
    }
  }
}

// Keeps the oldest row (lowest createdAt), repoints every other member's
// ProtoRequest.manufacturerId onto it, then deletes the now-unreferenced
// duplicates.
async function mergeGroup(group: DuplicateGroup) {
  const [keep, ...rest] = group.members;
  if (rest.length === 0) return; // already resolved by an earlier merge pass

  const duplicateIds = rest.map((m) => m.id);
  await prisma.$transaction([
    prisma.protoRequest.updateMany({
      where: { manufacturerId: { in: duplicateIds } },
      data: { manufacturerId: keep.id },
    }),
    prisma.manufacturerMaster.deleteMany({ where: { id: { in: duplicateIds } } }),
  ]);
  console.log(`Merged ${duplicateIds.length} duplicate(s) of "${keep.name}" into ${keep.id}.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
