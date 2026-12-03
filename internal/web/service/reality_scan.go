package service

import "github.com/mhsanaei/3x-ui/v3/internal/realityscan"

func (s *ServerService) ScanRealityTarget(target string) (*realityscan.RealityScanResult, error) {
	return realityscan.ScanTarget(target)
}

func (s *ServerService) ScanRealityTargets(targetsCSV string) ([]*realityscan.RealityScanResult, error) {
	return realityscan.ScanTargets(targetsCSV)
}
