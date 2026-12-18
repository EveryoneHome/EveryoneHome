//go:build !linux && !darwin

package api

func diskFree(string) uint64 { return 0 }
