import { X509Certificate } from 'node:crypto';
import { BadRequest } from '../../common/errors';

export interface CertInfo {
  fingerprint256: string;
  subject: string;
  issuer: string;
  validTo: Date;
  keyBits?: number;
}

/** Parses and validates a partner client certificate (PEM) used for northbound mTLS. */
export function inspectClientCert(pem: string): CertInfo {
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(pem);
  } catch {
    throw BadRequest('Client certificate is not a valid PEM encoded X.509 certificate');
  }
  const validTo = new Date(cert.validTo);
  const validFrom = new Date(cert.validFrom);
  const now = new Date();
  if (validTo <= now) throw BadRequest('Client certificate has expired');
  if (validFrom > now) throw BadRequest('Client certificate is not yet valid');
  if (cert.ca) throw BadRequest('Provide the client (leaf) certificate, not a CA certificate');
  const details = cert.publicKey.asymmetricKeyDetails;
  if (cert.publicKey.asymmetricKeyType === 'rsa' && (details?.modulusLength ?? 0) < 2048) throw BadRequest('RSA keys must be at least 2048 bits');
  if ((validTo.getTime() - validFrom.getTime()) / 86400000 > 825) throw BadRequest('Client certificate validity must not exceed 825 days');
  return { fingerprint256: cert.fingerprint256, subject: cert.subject, issuer: cert.issuer, validTo, keyBits: details?.modulusLength };
}
