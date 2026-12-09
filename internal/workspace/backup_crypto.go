package workspace

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"strings"
)

const (
	backupCipherAlg        = "aes-256-gcm"
	backupCipherKDF        = "pbkdf2-sha256"
	backupKDFMinimumIter   = 10000
	backupKDFDefaultIter   = 210000
	backupSaltBytes        = 16
	backupNonceBytes       = 12
	backupAES256KeyBytes   = 32
	ErrBackupDecryptPrefix = "解密备份失败"
)

type encryptedPayloadEnvelope struct {
	Alg           string `json:"alg"`
	KDF           string `json:"kdf"`
	Iterations    int    `json:"iterations"`
	SaltB64       string `json:"saltB64"`
	NonceB64      string `json:"nonceB64"`
	CiphertextB64 string `json:"ciphertextB64"`
}

func encryptBackupPayload(plaintext []byte, passphrase string) (*encryptedPayloadEnvelope, error) {
	trimmed := strings.TrimSpace(passphrase)
	if trimmed == "" {
		return nil, errors.New("启用备份加密时必须填写加密密码")
	}

	salt := make([]byte, backupSaltBytes)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return nil, fmt.Errorf("generate backup salt: %w", err)
	}

	key, err := pbkdf2.Key(sha256.New, trimmed, salt, backupKDFDefaultIter, backupAES256KeyBytes)
	if err != nil {
		return nil, fmt.Errorf("derive backup encryption key: %w", err)
	}

	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("init AES cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("init GCM mode: %w", err)
	}

	nonce := make([]byte, backupNonceBytes)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, fmt.Errorf("generate backup nonce: %w", err)
	}

	ciphertext := gcm.Seal(nil, nonce, plaintext, []byte(backupCipherAlg))
	return &encryptedPayloadEnvelope{
		Alg:           backupCipherAlg,
		KDF:           backupCipherKDF,
		Iterations:    backupKDFDefaultIter,
		SaltB64:       base64.StdEncoding.EncodeToString(salt),
		NonceB64:      base64.StdEncoding.EncodeToString(nonce),
		CiphertextB64: base64.StdEncoding.EncodeToString(ciphertext),
	}, nil
}

func decryptBackupPayload(enc *encryptedPayloadEnvelope, passphrase string) ([]byte, error) {
	if enc == nil {
		return nil, fmt.Errorf("%s：缺少密文载荷", ErrBackupDecryptPrefix)
	}
	if enc.Alg != backupCipherAlg || enc.KDF != backupCipherKDF {
		return nil, fmt.Errorf("%s：不支持的加密算法 %s/%s", ErrBackupDecryptPrefix, enc.Alg, enc.KDF)
	}
	if enc.Iterations < backupKDFMinimumIter || enc.Iterations > 5_000_000 {
		return nil, fmt.Errorf("%s：无效的密钥派生迭代次数", ErrBackupDecryptPrefix)
	}
	trimmed := strings.TrimSpace(passphrase)
	if trimmed == "" {
		return nil, fmt.Errorf("%s：请输入备份解密密码", ErrBackupDecryptPrefix)
	}

	salt, err := base64.StdEncoding.DecodeString(enc.SaltB64)
	if err != nil || len(salt) < 8 {
		return nil, fmt.Errorf("%s：盐值格式无效", ErrBackupDecryptPrefix)
	}
	nonce, err := base64.StdEncoding.DecodeString(enc.NonceB64)
	if err != nil || len(nonce) != backupNonceBytes {
		return nil, fmt.Errorf("%s：Nonce 格式无效", ErrBackupDecryptPrefix)
	}
	ciphertext, err := base64.StdEncoding.DecodeString(enc.CiphertextB64)
	if err != nil || len(ciphertext) == 0 {
		return nil, fmt.Errorf("%s：密文格式无效", ErrBackupDecryptPrefix)
	}

	key, err := pbkdf2.Key(sha256.New, trimmed, salt, enc.Iterations, backupAES256KeyBytes)
	if err != nil {
		return nil, fmt.Errorf("%s：密钥派生失败: %w", ErrBackupDecryptPrefix, err)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("%s：初始化解密器失败: %w", ErrBackupDecryptPrefix, err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("%s：初始化 GCM 失败: %w", ErrBackupDecryptPrefix, err)
	}

	plaintext, err := gcm.Open(nil, nonce, ciphertext, []byte(backupCipherAlg))
	if err != nil {
		return nil, fmt.Errorf("%s：解密密码错误或备份文件已损坏", ErrBackupDecryptPrefix)
	}
	return plaintext, nil
}
