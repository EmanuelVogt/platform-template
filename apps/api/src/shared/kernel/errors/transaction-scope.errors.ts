/**
 * Deliberadamente NÃO estendem DomainError (mesma razão do
 * NestedAcquisitionError): são bugs de programação, caem no fallback 500 do
 * ProblemDetailsFilter sem ecoar a mensagem.
 */
export class TransactionClosedError extends Error {
  constructor() {
    super(
      "A transação deste escopo já terminou: o executor foi devolvido ao pool. " +
        "Uma continuação solta (promise sem await, timer) está usando o escopo " +
        "depois do COMMIT/ROLLBACK; abra uma transação própria ou use onCommit."
    )
    this.name = "TransactionClosedError"
  }
}

export class TransactionRollbackOnlyError extends Error {
  constructor() {
    super(
      "A transação foi marcada rollback-only: uma chamada que entrou nela " +
        "(join) falhou e o chamador engoliu o erro. O COMMIT foi recusado."
    )
    this.name = "TransactionRollbackOnlyError"
  }
}

export class TransactionOptionsConflictError extends Error {
  constructor(requested: string, actual: string) {
    super(
      `Chamada pediu ${requested}, mas entrou numa transação ${actual}: ` +
        "isolation/readOnly só valem ao abrir a tx física. Abra a tx externa " +
        "com a opção mais forte ou mova a chamada para fora dela."
    )
    this.name = "TransactionOptionsConflictError"
  }
}

export class NonTransactionalInTransactionError extends Error {
  constructor(method: string, reason: string) {
    super(
      `${method} é @NonTransactional ("${reason}") mas foi chamado dentro de ` +
        "uma transação: o IO externo prenderia a conexão do pool. Faça o IO " +
        "antes de abrir a transação (leitura externa, depois escrita " +
        "transacional) ou persista o resultado numa transação curta própria."
    )
    this.name = "NonTransactionalInTransactionError"
  }
}
