/** Error con mensaje claro en español que el backend devuelve tal cual a la app y al MCP. */
export class ErrorMostrador extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    mensaje: string,
    public readonly requestId?: string,
    /**
     * true si no sabemos si pey aplicó la operación (sin respuesta, timeout o 5xx genérico).
     * Al crear un QR, esto significa que NO hay que generar otro a ciegas.
     */
    public readonly incierto = false,
  ) {
    super(mensaje);
  }

  toJSON() {
    return {
      error: {
        codigo: this.codigo,
        mensaje: this.message,
        ...(this.requestId ? { requestIdPey: this.requestId } : {}),
      },
    };
  }
}

/** Error crudo del API de pey: { error: { message, type, requestId } }. */
export class PeyApiError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly type: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
  }
}

/**
 * Traduce un error de pey a uno de Mostrador con un mensaje útil para quien cobra.
 * Tipos tomados de https://docs.pey.mx/openapi.json (versión 2026-10-20).
 */
export function mapearErrorPey(e: PeyApiError): ErrorMostrador {
  const rid = e.requestId;
  const msg = e.message ?? '';
  switch (e.type) {
    case 'INVALID_STATE':
      if (/codi enabled/i.test(msg)) {
        return new ErrorMostrador(
          422,
          'CODI_NO_HABILITADO',
          'Tu API key de pey no tiene CoDi habilitado. Actívalo desde el portal de pey (Desarrollador) o con soporte de pey y vuelve a intentar.',
          rid,
        );
      }
      return new ErrorMostrador(409, 'ESTADO_INVALIDO_PEY', `pey rechazó la operación por estado inválido: ${msg}`, rid);
    case 'PEY_CONSISTENCY_ERROR':
      if (/bankAccountId/i.test(msg)) {
        return new ErrorMostrador(
          422,
          'SIN_CUENTA_CODI',
          'Tu API key de pey no tiene una cuenta bancaria CoDi ligada. Registra una cuenta en pey y configura PEY_BANK_ACCOUNT_ID, o liga una cuenta a la API key desde el portal.',
          rid,
        );
      }
      return new ErrorMostrador(502, 'PEY_INCONSISTENCIA', `pey reportó una inconsistencia en tu cuenta: ${msg}`, rid);
    case 'BANK_ACCOUNT_NOT_FOUND':
      return new ErrorMostrador(
        422,
        'CUENTA_BANCARIA_NO_ENCONTRADA',
        'La cuenta bancaria configurada (PEY_BANK_ACCOUNT_ID) no existe o pertenece a otra API key. Revisa el ID en el portal de pey.',
        rid,
      );
    case 'INVALID_AMOUNT':
      return new ErrorMostrador(400, 'MONTO_INVALIDO', `pey rechazó el monto: ${msg}`, rid);
    case 'INVALID_PARAMETER':
    case 'INVALID_REQUEST':
    case 'INCOMPLETE_PARAMETERS':
    case 'BAD_REQUEST':
      return new ErrorMostrador(400, 'SOLICITUD_INVALIDA', `pey rechazó la solicitud: ${msg}`, rid);
    case 'CALL_LIMIT_REACHED':
      return new ErrorMostrador(
        429,
        'LIMITE_PEY',
        'Se alcanzó el límite de llamadas al API de pey para este periodo. Espera un momento o revisa tu plan en pey.',
        rid,
      );
    case 'SERVICE_UNAVAILABLE':
    case 'FLAGS_UNAVAILABLE':
      return new ErrorMostrador(503, 'PEY_NO_DISPONIBLE', 'El servicio de pey está en mantenimiento. Intenta de nuevo en unos minutos.', rid);
    case 'NOT_FOUND':
    case 'TRANSACTION_NOT_FOUND':
    case 'CODI_QR_NOT_FOUND':
      return new ErrorMostrador(404, 'NO_ENCONTRADO_EN_PEY', `pey no encontró el recurso: ${msg}`, rid);
    default:
      if (e.httpStatus === 401 || e.httpStatus === 403) {
        return new ErrorMostrador(
          502,
          'API_KEY_INVALIDA',
          'pey rechazó la API key (inválida, revocada o sin permisos). Revisa PEY_API_KEY en el servidor.',
          rid,
        );
      }
      if (e.httpStatus === 404) return new ErrorMostrador(404, 'NO_ENCONTRADO_EN_PEY', `pey no encontró el recurso: ${msg}`, rid);
      return new ErrorMostrador(
        502,
        'ERROR_PEY',
        `Error de pey (${e.type || e.httpStatus}): ${msg || 'sin detalle'}`,
        rid,
        e.httpStatus >= 500, // un 5xx genérico no garantiza que la operación no se aplicó
      );
  }
}
