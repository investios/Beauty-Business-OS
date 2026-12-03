import OwnerShell from "@/components/OwnerShell";
import { getDb, rows } from "@/lib/db";
import { TEMPLATE_CSV } from "@/lib/import-clients";
import ImportPanel from "./ImportPanel";
export const dynamic = "force-dynamic";

export default function ImportPage() {
  return (
    <OwnerShell current="clients">
      {async (t) => {
        const list = await rows<{ id: string; filename: string; status: string; created_count: number; created_at: string }>(await getDb(), "SELECT id,filename,status,created_count,created_at FROM import_batches WHERE tenant_id=?1 ORDER BY created_at DESC LIMIT 10", [t.id]).catch(() => []);
        return (<>
          <p><a href="/owner/clients">← Клиенты</a></p>
          <h1>Импорт клиентов</h1>
          <p className="hint">Сначала файл проверяется, ничего не создаётся. Похожие клиенты не сливаются сами, их нужно проверить вручную. Настоящую базу загружайте только после подтверждения происхождения и согласий.</p>
          <ImportPanel template={TEMPLATE_CSV} applied={list.filter((b) => b.status === "applied").map((b) => ({ id: b.id, label: `${b.filename || "файл"}, создано ${b.created_count}` }))} />
          {list.length > 0 && <section className="panel"><h2>Прошлые импорты</h2><ul>{list.map((b) => <li key={b.id}>{b.filename || "файл"}: {b.status === "applied" ? `создано ${b.created_count}` : b.status === "undone" ? "отменён" : "только проверка"}</li>)}</ul></section>}
        </>);
      }}
    </OwnerShell>
  );
}
