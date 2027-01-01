package repository

import (
	"encoding/json"
	"os"
	"testing"
)

func TestTapinDestinationNames(t *testing.T) {
	var nodes []geoTreeNode
	if err := json.Unmarshal([]byte(`[{"code":"1","title":"تهران","cities":[{"code":1813,"title":"ري"},{"code":2,"title":"حسن آباد-تهران"},{"code":3,"title":"قلعه-شرق"},{"code":4,"title":"قلعه-غرب"},{"code":5,"title":"شهر"},{"code":6,"title":"شهر"}]},{"code":2,"title":"كرمان","cities":[{"code":"11","title":"كرمان"}]}]`), &nodes); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		province, city string
		want           int
	}{
		{"تهران", "ری", 1813}, {"کرمان", "کرمان", 11}, {"تهران", "حسن‌آباد", 2}, {"تهران", "حسن آباد-تهران", 2}, {"تهران", "قلعه-غرب", 4}, {"تهران", "قلعه", 0}, {"تهران", "شهر", 0}, {"تهران", "ری-دیگر", 0}, {"کرمان", "ری", 0}, {"", "ری", 0}, {"تهران", "", 0}, {"نامعتبر", "نامعتبر", 0},
	} {
		_, cid, ok, err := matchTapinDestination(nodes, tc.province, tc.city)
		if err != nil || ok != (tc.want != 0) || cid != tc.want {
			t.Errorf("%s/%s: %d %t %v", tc.province, tc.city, cid, ok, err)
		}
	}
}
func TestTapinLocalGeoSnapshot(t *testing.T) {
	path := os.Getenv("TAPIN_TEST_GEO_TREE")
	if path == "" {
		t.Skip("optional local geography snapshot")
	}
	b, e := os.ReadFile(path)
	if e != nil {
		t.Fatal(e)
	}
	var nodes []geoTreeNode
	if err := json.Unmarshal(b, &nodes); err != nil {
		t.Fatal(err)
	}
	var mapped, ambiguous int
	for _, p := range nodes {
		counts := map[string]int{}
		for _, c := range p.Cities {
			counts[tapinGeoKey(c.Title)]++
		}
		for _, c := range p.Cities {
			pid, cid, ok, _ := matchTapinDestination(nodes, tapinGeoLetters.Replace(p.Title), tapinGeoLetters.Replace(c.Title))
			if counts[tapinGeoKey(c.Title)] > 1 {
				if ok {
					t.Fatal("ambiguous destination accepted")
				}
				ambiguous++
				continue
			}
			want, _ := geoCodeInt(c.Code)
			prov, _ := geoCodeInt(p.Code)
			if !ok || cid != want || pid != prov {
				t.Fatalf("wrong route %d/%d", prov, want)
			}
			mapped++
		}
	}
	if mapped == 0 {
		t.Fatal("empty tree")
	}
	t.Logf("provinces=%d matched=%d ambiguous blocked=%d", len(nodes), mapped, ambiguous)
}
