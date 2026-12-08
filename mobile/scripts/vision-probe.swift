import Foundation
import Vision
import ImageIO
import CoreImage
let classifier = VNClassifyImageRequest()
if CommandLine.arguments.count == 1 {
 print(try classifier.supportedIdentifiers().joined(separator:"\n"))
} else {
 for file in CommandLine.arguments.dropFirst() {
  let handler = VNImageRequestHandler(url:URL(fileURLWithPath:file),options:[:])
  let faces = VNDetectFaceRectanglesRequest()
  let text = VNDetectTextRectanglesRequest()
  let aesthetic = VNCalculateImageAestheticsScoresRequest()
  let feature = VNGenerateImageFeaturePrintRequest()
  try handler.perform([classifier,faces,text,aesthetic,feature])
  let labels = (classifier.results ?? []).prefix(12).map{"\($0.identifier):\(String(format:"%.3f",$0.confidence))"}
  print(URL(fileURLWithPath:file).lastPathComponent,labels, "faces",faces.results?.count ?? 0,"text",text.results?.count ?? 0,"aesthetic",aesthetic.results?.first?.overallScore ?? -10,"utility",aesthetic.results?.first?.isUtility ?? false,"feature",feature.results?.first?.elementCount ?? 0)
 }
}
