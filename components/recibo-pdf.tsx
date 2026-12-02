import { join } from "node:path";
import { Document, Font, Image, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDateBR } from "@/lib/dates";
import { documentLabel } from "@/lib/documents";
import { isValidLogoBytes, logoFormat } from "@/lib/logo";
import { receiptBody, receiptNumber } from "@/lib/recibo-avulso";

// A Helvetica padrão do @react-pdf não cobre caracteres fora do Latin-1 (ex.: "Łukasz" sai "Aukasz").
// Registramos uma fonte Unicode embutida no repositório (não depende de fonte do sistema nem do Windows).
const FONT_DIR = join(process.cwd(), "public", "fonts");
Font.register({ family: "RecebeFacil", src: join(FONT_DIR, "segui.ttf") });
Font.register({ family: "RecebeFacil-Bold", src: join(FONT_DIR, "segui-bold.ttf") });

export type ReceiptPdfData = {
  receipt: { id: string; amountCents: number; clientName: string; clientDocument: string; description: string; text: string; paidOn: string };
  org: { tradeName: string; legalName: string; document: string; address: string; phone: string; receiptText: string };
  logo: { mime: string; bytes: Buffer } | null;
};

const styles = StyleSheet.create({
  // A4 (595 x 842 pt): margens de 56 pt nas laterais (~2 cm) e 50 pt em cima e embaixo.
  page: { paddingTop: 50, paddingBottom: 50, paddingHorizontal: 56, fontFamily: "RecebeFacil", fontSize: 11, color: "#0f172a" },
  header: { alignItems: "center", borderBottomWidth: 1, borderBottomColor: "#cbd5e1", paddingBottom: 14 },
  logo: { height: 64, maxWidth: 220, objectFit: "contain", marginBottom: 8 },
  name: { fontSize: 20, fontFamily: "RecebeFacil-Bold", textAlign: "center" },
  info: { fontSize: 10, color: "#475569", textAlign: "center", marginTop: 2 },
  titleBox: { alignItems: "center", marginTop: 18, marginBottom: 14 },
  title: { fontSize: 16, fontFamily: "RecebeFacil-Bold", letterSpacing: 2 },
  number: { fontSize: 11, color: "#475569", marginTop: 2 },
  // Parágrafo de recibo: primeira linha recuada (~1,25 cm), justificado e entrelinha de 1,7 (confortável para ler e assinar em A4).
  body: { marginTop: 8, fontSize: 12, lineHeight: 1.7, textAlign: "justify", textIndent: 36 },
  signature: { marginTop: 90, alignItems: "center" },
  line: { width: 240, borderTopWidth: 1, borderTopColor: "#0f172a", marginBottom: 4 },
  signer: { fontFamily: "RecebeFacil-Bold", textAlign: "center" },
  signerInfo: { fontSize: 10, color: "#475569", textAlign: "center", marginTop: 2 },
});

function ReceiptDocument({ receipt, org, logo }: ReceiptPdfData) {
  const format = logo ? logoFormat(logo.mime) : null;
  // Logo só entra no PDF se a imagem inteira decodificar; senão o cabeçalho cai para o nome da empresa.
  const image = logo && format && isValidLogoBytes(logo.bytes, format) ? { data: logo.bytes, format } : null;
  const body = receiptBody(receipt, org);
  const date = formatDateBR(receipt.paidOn);
  return (
    <Document title={`Recibo ${receiptNumber(receipt.id)}`} author={org.tradeName} language="pt-BR">
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          {image ? <Image src={image} style={styles.logo} /> : <Text style={styles.name}>{org.tradeName}</Text>}
          {org.legalName && (image || org.legalName !== org.tradeName) ? <Text style={styles.info}>{org.legalName}</Text> : null}
          {org.document ? <Text style={styles.info}>{documentLabel(org.document)} {org.document}</Text> : null}
          {org.address ? <Text style={styles.info}>{org.address}</Text> : null}
          {org.phone ? <Text style={styles.info}>{org.phone}</Text> : null}
        </View>
        <View style={styles.titleBox}>
          <Text style={styles.title}>RECIBO</Text>
          <Text style={styles.number}>Nº {receiptNumber(receipt.id)}</Text>
        </View>
        <Text style={styles.body}>{body}</Text>
        <View style={styles.signature} wrap={false}>
          <View style={styles.line} />
          <Text style={styles.signer}>{org.tradeName}</Text>
          {org.document ? <Text style={styles.signerInfo}>{documentLabel(org.document)} {org.document}</Text> : null}
          <Text style={styles.signerInfo}>{date}</Text>
        </View>
      </Page>
    </Document>
  );
}

export async function renderReceiptPdf(data: ReceiptPdfData): Promise<Buffer> {
  try {
    return await renderToBuffer(<ReceiptDocument {...data} />);
  } catch (error) {
    // Um logo antigo/corrompido não pode derrubar o recibo: tenta de novo sem logo (o cabeçalho cai para o nome da empresa).
    if (!data.logo) throw error;
    return await renderToBuffer(<ReceiptDocument {...data} logo={null} />);
  }
}
