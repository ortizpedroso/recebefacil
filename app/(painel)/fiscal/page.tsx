import { cancelFiscalAction, issueFiscalAction } from "@/app/actions";
import { ConfirmAction } from "@/components/confirm-action";
import { buttonClass, Card, money, Title } from "@/components/ui";
import { loadFiscalScreen } from "@/lib/fiscal";
import { requireSession } from "@/lib/session";

export default async function FiscalPage() {
  const session = await requireSession();
  const { documents, canAct, salesWithoutNota } = await loadFiscalScreen(session.db, session.org.id, session.role, session.permissions);
  return (
    <div className="space-y-4">
      <Title hint="A nota da sua venda, em seu nome, para o seu comprador.">Notas fiscais</Title>
      <Card className="space-y-2 text-sm text-slate-700">
        <p>A nota fiscal dos produtos ou serviços que você vende é emitida em seu nome para o seu comprador.</p>
        <p>Se quiser, você pode ativar a emissão automática pela plataforma. Nesse momento, a plataforma emite a nota em seu nome a cada venda confirmada, com o custo de emissão informado antes da ativação, se houver.</p>
        <p>Se preferir emitir pelo seu próprio sistema, é só não ativar. A responsabilidade pela nota da sua venda continua sendo sua.</p>
      </Card>
      {canAct && salesWithoutNota.length > 0 ? (
        <Card>
          <p className="mb-2 font-medium">Emitir a partir da venda</p>
          {salesWithoutNota.map((sale) => (
            <div key={sale.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] py-2 text-sm">
              <span>Venda {sale.id}</span>
              <span>{money(sale.totalCents)}</span>
              <ConfirmAction label="Emitir" confirmLabel="Emitir nota" message="A nota fiscal interna será emitida para esta venda." action={issueFiscalAction.bind(null, sale.id)} className={buttonClass} />
            </div>
          ))}
        </Card>
      ) : null}
      <Card>
        <p className="mb-2 font-medium">Documentos</p>
        {documents.length === 0 ? <p className="text-sm text-[#64748B]">Nenhuma nota ainda.</p> : null}
        {documents.map((document) => (
          <div key={document.id} className="flex flex-wrap items-center gap-3 border-t border-[#E2E8F0] py-2 text-sm">
            <span>{document.number === null ? "Sem número" : `Série ${document.series} número ${document.number}`}</span>
            <span>{money(document.totalCents)}</span>
            <span>{document.status}</span>
            <span className="text-xs text-[#64748B]">{document.accessKey ?? ""}</span>
            {canAct && document.status === "pendente" ? (
              <ConfirmAction label="Emitir" confirmLabel="Emitir nota" message="A nota fiscal interna será emitida para esta venda." action={issueFiscalAction.bind(null, document.saleId)} className={buttonClass} />
            ) : null}
            {canAct && document.status === "emitida" ? (
              <ConfirmAction label="Cancelar" confirmLabel="Cancelar nota" message="A nota fiscal será cancelada." action={cancelFiscalAction.bind(null, document.id)} className="text-[#EF4444]" danger />
            ) : null}
          </div>
        ))}
      </Card>
    </div>
  );
}