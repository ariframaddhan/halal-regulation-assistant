import { NextResponse } from "next/server";
import { deleteHistory, getVisitor, isOwner, loadHistory } from "@/lib/account";

const notLoggedIn = () =>
  NextResponse.json({ error: "Silakan masuk terlebih dahulu." }, { status: 401 });

function failed(error: unknown) {
  console.error(error);
  return NextResponse.json({ error: "Terjadi kesalahan. Silakan coba lagi." }, { status: 500 });
}

export async function GET() {
  try {
    const visitor = await getVisitor();
    if (visitor.tier === "guest") return notLoggedIn();
    const [entries, owner] = await Promise.all([loadHistory(visitor.userId), isOwner()]);
    return NextResponse.json({
      tier: visitor.tier,
      entries,
      // Only the owner is told that this page exists: keep its address out of the browser code.
      ...(owner && { ownerLink: { href: "/dashboard", label: "Dashboard" } }),
    });
  } catch (error) {
    return failed(error);
  }
}

// ?id=... deletes one question, ?all=1 deletes every question of the account.
export async function DELETE(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  if (!id && params.get("all") !== "1") {
    return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 400 });
  }
  try {
    const visitor = await getVisitor();
    if (visitor.tier === "guest") return notLoggedIn();
    await deleteHistory(visitor.userId, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failed(error);
  }
}
