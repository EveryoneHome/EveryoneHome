// Package ehcrypto is the reference implementation of the EveryoneHome
// end-to-end encryption format (spec/crypto.md). The server never calls Open
// or Unwrap: only clients (the demo simulator, the MCP client and the tests)
// hold circle keys. The TypeScript, Kotlin and Swift implementations must
// produce the same bytes for the vectors in spec/vectors.json.
package ehcrypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Prefixes of the three string formats.
const (
	SealPrefix     = "enc:v1:"
	WrapPrefix     = "wrap:v1:"
	RecoveryPrefix = "rec:v1:"
	KeySize        = 32
	NonceSize      = 12
	// RecoveryIterations is the PBKDF2-SHA256 work factor for recovery codes.
	RecoveryIterations = 310000
)

// Purposes bind a ciphertext to what it is, so a place can never be replayed
// as a location or a profile.
const (
	PurposeLocation = "location"
	PurposePlace    = "place"
	PurposeProfile  = "profile"
	PurposeCircle   = "circle"
	PurposeEvent    = "event"
	PurposeDevice   = "device"
	PurposeExport   = "export"
	// PurposeKeyChain seals a new circle key with the previous one, so devices
	// can tell a real rotation from a key the server made up.
	PurposeKeyChain = "keychain"
)

var (
	b64 = base64.RawURLEncoding
	// SealedPattern matches a sealed value; the server uses it to refuse
	// anything that is not ciphertext.
	SealedPattern = regexp.MustCompile(`^enc:v1:[0-9]{1,9}:[A-Za-z0-9_-]{38,}$`)
	WrapPattern   = regexp.MustCompile(`^wrap:v1:[A-Za-z0-9_-]{160,}$`)
	ErrFormat     = errors.New("ehcrypto: malformed value")
	ErrAuth       = errors.New("ehcrypto: authentication failed")
)

// AAD returns the associated data for a purpose in a circle.
func AAD(purpose, circleID string) []byte {
	return []byte("everyonehome:v1:" + purpose + ":" + circleID)
}

// NewKey returns a fresh random 256-bit circle key.
func NewKey() []byte {
	k := make([]byte, KeySize)
	if _, err := rand.Read(k); err != nil {
		panic(err)
	}
	return k
}

func gcm(key []byte) (cipher.AEAD, error) {
	if len(key) != KeySize {
		return nil, fmt.Errorf("ehcrypto: key must be %d bytes", KeySize)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// Seal encrypts plaintext with a random nonce.
func Seal(key []byte, epoch int, purpose, circleID string, plaintext []byte) (string, error) {
	nonce := make([]byte, NonceSize)
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return SealWithNonce(key, epoch, purpose, circleID, plaintext, nonce)
}

// SealWithNonce is Seal with a caller-chosen nonce. Only test vectors use it.
func SealWithNonce(key []byte, epoch int, purpose, circleID string, plaintext, nonce []byte) (string, error) {
	a, err := gcm(key)
	if err != nil {
		return "", err
	}
	if len(nonce) != NonceSize {
		return "", ErrFormat
	}
	ct := a.Seal(nil, nonce, plaintext, AAD(purpose, circleID))
	return SealPrefix + strconv.Itoa(epoch) + ":" + b64.EncodeToString(append(append([]byte{}, nonce...), ct...)), nil
}

// Epoch returns the key epoch a sealed value was made with.
func Epoch(sealed string) (int, error) {
	if !strings.HasPrefix(sealed, SealPrefix) {
		return 0, ErrFormat
	}
	rest := sealed[len(SealPrefix):]
	i := strings.IndexByte(rest, ':')
	if i <= 0 {
		return 0, ErrFormat
	}
	return strconv.Atoi(rest[:i])
}

// Open decrypts a sealed value.
func Open(key []byte, purpose, circleID, sealed string) ([]byte, error) {
	if !SealedPattern.MatchString(sealed) {
		return nil, ErrFormat
	}
	rest := sealed[len(SealPrefix):]
	raw, err := b64.DecodeString(rest[strings.IndexByte(rest, ':')+1:])
	if err != nil || len(raw) < NonceSize+16 {
		return nil, ErrFormat
	}
	a, err := gcm(key)
	if err != nil {
		return nil, err
	}
	pt, err := a.Open(nil, raw[:NonceSize], raw[NonceSize:], AAD(purpose, circleID))
	if err != nil {
		return nil, ErrAuth
	}
	return pt, nil
}

// DeviceKey is a device's P-256 key pair used to receive circle keys.
type DeviceKey struct{ priv *ecdh.PrivateKey }

// NewDeviceKey generates a device key pair.
func NewDeviceKey() (*DeviceKey, error) {
	p, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	return &DeviceKey{p}, nil
}

// DeviceKeyFromPrivate loads a device key from its 32-byte scalar.
func DeviceKeyFromPrivate(d []byte) (*DeviceKey, error) {
	p, err := ecdh.P256().NewPrivateKey(d)
	if err != nil {
		return nil, err
	}
	return &DeviceKey{p}, nil
}

// Private returns the 32-byte private scalar.
func (k *DeviceKey) Private() []byte { return k.priv.Bytes() }

// Public returns the uncompressed public key, base64url without padding.
func (k *DeviceKey) Public() string { return b64.EncodeToString(k.priv.PublicKey().Bytes()) }

// ValidPublicKey reports whether s is a valid encoded P-256 public key.
func ValidPublicKey(s string) bool {
	raw, err := b64.DecodeString(s)
	if err != nil || len(raw) != 65 {
		return false
	}
	_, err = ecdh.P256().NewPublicKey(raw)
	return err == nil
}

func wrapKEK(shared, ephPub, recipPub []byte, circleID string, epoch int) ([]byte, error) {
	salt := append(append([]byte{}, ephPub...), recipPub...)
	return hkdf.Key(sha256.New, shared, salt, "everyonehome:v1:wrap:"+circleID+":"+strconv.Itoa(epoch), KeySize)
}

// Wrap encrypts a circle key for one device's public key.
func Wrap(circleKey []byte, recipientPublic, circleID string, epoch int) (string, error) {
	eph, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, NonceSize)
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return WrapDeterministic(circleKey, recipientPublic, circleID, epoch, eph.Bytes(), nonce)
}

// WrapDeterministic is Wrap with a chosen ephemeral scalar and nonce, for vectors.
func WrapDeterministic(circleKey []byte, recipientPublic, circleID string, epoch int, ephPriv, nonce []byte) (string, error) {
	rp, err := b64.DecodeString(recipientPublic)
	if err != nil {
		return "", ErrFormat
	}
	pub, err := ecdh.P256().NewPublicKey(rp)
	if err != nil {
		return "", ErrFormat
	}
	eph, err := ecdh.P256().NewPrivateKey(ephPriv)
	if err != nil {
		return "", err
	}
	shared, err := eph.ECDH(pub)
	if err != nil {
		return "", err
	}
	ephPub := eph.PublicKey().Bytes()
	kek, err := wrapKEK(shared, ephPub, rp, circleID, epoch)
	if err != nil {
		return "", err
	}
	a, err := gcm(kek)
	if err != nil {
		return "", err
	}
	ct := a.Seal(nil, nonce, circleKey, nil)
	out := append(append(append([]byte{}, ephPub...), nonce...), ct...)
	return WrapPrefix + b64.EncodeToString(out), nil
}

// Unwrap recovers a circle key with the device's private key.
func (k *DeviceKey) Unwrap(wrapped, circleID string, epoch int) ([]byte, error) {
	if !strings.HasPrefix(wrapped, WrapPrefix) {
		return nil, ErrFormat
	}
	raw, err := b64.DecodeString(wrapped[len(WrapPrefix):])
	if err != nil || len(raw) != 65+NonceSize+KeySize+16 {
		return nil, ErrFormat
	}
	ephPub, err := ecdh.P256().NewPublicKey(raw[:65])
	if err != nil {
		return nil, ErrFormat
	}
	shared, err := k.priv.ECDH(ephPub)
	if err != nil {
		return nil, err
	}
	kek, err := wrapKEK(shared, raw[:65], k.priv.PublicKey().Bytes(), circleID, epoch)
	if err != nil {
		return nil, err
	}
	a, err := gcm(kek)
	if err != nil {
		return nil, err
	}
	pt, err := a.Open(nil, raw[65:65+NonceSize], raw[65+NonceSize:], nil)
	if err != nil {
		return nil, ErrAuth
	}
	return pt, nil
}

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// NewRecoveryCode returns a 100-bit code like ABCD-EFGH-JKMN-PQRS-TVWX.
func NewRecoveryCode() string {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	var sb strings.Builder
	for i, c := range b {
		if i > 0 && i%4 == 0 {
			sb.WriteByte('-')
		}
		sb.WriteByte(crockford[int(c)%32])
	}
	return sb.String()
}

// NormalizeRecoveryCode upper-cases a code and drops separators; it maps the
// letters people confuse (O, I, L) to digits as Crockford base32 does.
func NormalizeRecoveryCode(code string) string {
	var sb strings.Builder
	for _, r := range strings.ToUpper(code) {
		switch {
		case r == 'O':
			sb.WriteByte('0')
		case r == 'I' || r == 'L':
			sb.WriteByte('1')
		case strings.ContainsRune(crockford, r):
			sb.WriteRune(r)
		}
	}
	return sb.String()
}

// SealRecovery protects a circle key with a recovery code.
func SealRecovery(code string, circleKey []byte, epoch int, circleID string) (string, error) {
	salt := make([]byte, 16)
	nonce := make([]byte, NonceSize)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return SealRecoveryDeterministic(code, circleKey, epoch, circleID, salt, nonce)
}

// SealRecoveryDeterministic is SealRecovery with chosen salt and nonce, for vectors.
func SealRecoveryDeterministic(code string, circleKey []byte, epoch int, circleID string, salt, nonce []byte) (string, error) {
	kek, err := pbkdf2.Key(sha256.New, NormalizeRecoveryCode(code), salt, RecoveryIterations, KeySize)
	if err != nil {
		return "", err
	}
	a, err := gcm(kek)
	if err != nil {
		return "", err
	}
	pt := make([]byte, 4, 4+KeySize)
	binary.BigEndian.PutUint32(pt, uint32(epoch))
	pt = append(pt, circleKey...)
	ct := a.Seal(nil, nonce, pt, AAD("recovery", circleID))
	return RecoveryPrefix + b64.EncodeToString(append(append(append([]byte{}, salt...), nonce...), ct...)), nil
}

// OpenRecovery returns the circle key and its epoch.
func OpenRecovery(code, sealed, circleID string) ([]byte, int, error) {
	if !strings.HasPrefix(sealed, RecoveryPrefix) {
		return nil, 0, ErrFormat
	}
	raw, err := b64.DecodeString(sealed[len(RecoveryPrefix):])
	if err != nil || len(raw) != 16+NonceSize+4+KeySize+16 {
		return nil, 0, ErrFormat
	}
	kek, err := pbkdf2.Key(sha256.New, NormalizeRecoveryCode(code), raw[:16], RecoveryIterations, KeySize)
	if err != nil {
		return nil, 0, err
	}
	a, err := gcm(kek)
	if err != nil {
		return nil, 0, err
	}
	pt, err := a.Open(nil, raw[16:16+NonceSize], raw[16+NonceSize:], AAD("recovery", circleID))
	if err != nil {
		return nil, 0, ErrAuth
	}
	return pt[4:], int(binary.BigEndian.Uint32(pt[:4])), nil
}

// EncodeKey and DecodeKey move a circle key in invite links and QR codes.
func EncodeKey(k []byte) string { return b64.EncodeToString(k) }

// DecodeKey parses a base64url circle key.
func DecodeKey(s string) ([]byte, error) {
	k, err := b64.DecodeString(s)
	if err != nil || len(k) != KeySize {
		return nil, ErrFormat
	}
	return k, nil
}
