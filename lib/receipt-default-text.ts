// Texto padrão do corpo do recibo, usado quando nem o recibo nem a empresa têm texto próprio.
// Fica sozinho, sem imports, para a tela de configurações (cliente) poder mostrá-lo sem puxar o banco.
export const DEFAULT_RECEIPT_TEXT =
  "Recebemos de {cliente}, CPF/CNPJ nº {documento}, a importância de {valor} ({valor_extenso}), referente a {referente}. Para maior clareza e firmeza, firmamos o presente recibo.";
