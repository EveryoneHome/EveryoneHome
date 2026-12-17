package api

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// Every route in api.go must be documented in api/openapi.yaml.
func TestOpenAPICoversRoutes(t *testing.T) {
	src, _ := os.ReadFile("api.go")
	spec, err := os.ReadFile("../../api/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	re := regexp.MustCompile(`mux\.HandleFunc\("(GET|POST|PUT|PATCH|DELETE) /api/v1(/[^"]*)"`)
	for _, m := range re.FindAllStringSubmatch(string(src), -1) {
		path := m[2]
		if !strings.Contains(string(spec), "\n  "+path+":") {
			t.Errorf("%s %s is not in api/openapi.yaml", m[1], path)
		}
		block := string(spec)[strings.Index(string(spec), "\n  "+path+":"):]
		if next := strings.Index(block[3:], "\n  /"); next > 0 {
			block = block[:next+3]
		}
		if !strings.Contains(block, strings.ToLower(m[1])+":") {
			t.Errorf("%s %s: method missing in api/openapi.yaml", m[1], path)
		}
	}
}
